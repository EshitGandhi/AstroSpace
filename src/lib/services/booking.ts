import { prisma } from "@/lib/prisma";
import { validateSlotAvailability } from "./availability";
import { createNotification } from "./notification";
import { ConsultMode } from "@prisma/client";

interface CreateScheduledBookingParams {
  userId: string;
  panditId: string;
  startTime: Date;
  duration: number; // in minutes
  mode: ConsultMode;
  description?: string;
  packageId?: string;
  pricePerMinute: number; // In Rupees
}

/**
 * Creates a scheduled booking transaction, ensuring race-condition-free double booking check and wallet locking.
 */
export async function createScheduledBooking(params: CreateScheduledBookingParams) {
  const {
    userId,
    panditId,
    startTime,
    duration,
    mode,
    description,
    packageId,
    pricePerMinute
  } = params;

  const result = await prisma.$transaction(async (tx) => {
    const start = new Date(startTime);
    const end = new Date(start.getTime() + duration * 60 * 1000);

    // 1. Double Booking Prevention: Check overlapping active bookings for this Pandit
    const overlapping = await tx.consultation.findFirst({
      where: {
        panditId,
        status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] },
        scheduledTime: {
          lt: end,
          gt: new Date(start.getTime() - 2 * 60 * 60 * 1000) // check +/- 2 hours range
        }
      }
    });

    if (overlapping && overlapping.scheduledTime) {
      const overStart = new Date(overlapping.scheduledTime);
      const overDuration = overlapping.packageDuration || 30;
      const overEnd = new Date(overStart.getTime() + overDuration * 60 * 1000);

      // Overlap condition: S1 < E2 && E1 > S2
      if (start < overEnd && end > overStart) {
        throw new Error("SLOT_ALREADY_BOOKED");
      }
    }

    // 2. Active User Consultation check (user can't book if they have another active consultation session)
    const activeUserConsult = await tx.consultation.findFirst({
      where: {
        userId,
        status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] }
      }
    });
    if (activeUserConsult) {
      throw new Error("USER_HAS_ACTIVE_CONSULTATION");
    }

    // 3. Validate slot bounds, breaks, and overrides using our availability helper
    const isValid = await validateSlotAvailability(panditId, start, duration);
    if (!isValid) {
      throw new Error("INVALID_SLOT_TIME");
    }

    // 4. Validate user wallet balance
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    
    // Total lock amount is pricePerMinute * duration in Rupees, converted to Paisa
    const lockAmount = Math.round(pricePerMinute * duration * 100);

    if (user.walletBalance < lockAmount) {
      throw new Error("INSUFFICIENT_BALANCE");
    }

    // 5. Create scheduled Consultation
    const consultation = await tx.consultation.create({
      data: {
        userId,
        panditId,
        mode,
        status: "PENDING",
        isInstant: false,
        scheduledTime: start,
        packageDuration: duration,
        packagePrice: lockAmount,
        pricePerMinute: Math.round(pricePerMinute * 100),
        lockedAmount: lockAmount,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // Pandit has 24 hours to accept
        description,
        packageId
      },
      include: {
        pandit: {
          include: {
            user: true
          }
        }
      }
    });

    // 6. Lock Wallet Balance
    const balanceBefore = user.walletBalance;
    const balanceAfter = balanceBefore - lockAmount;

    await tx.walletTransaction.create({
      data: {
        userId,
        consultationId: consultation.id,
        type: "CONSULTATION_LOCK",
        amount: -lockAmount,
        balanceBefore,
        balanceAfter,
        description: `Balance locked for scheduled ${mode.toLowerCase()} consultation`
      }
    });

    await tx.user.update({
      where: { id: userId },
      data: { walletBalance: balanceAfter }
    });

    return consultation;
  });

  // 7. Send notification & event (after transaction commits successfully)
  await prisma.consultEvent.create({
    data: {
      consultationId: result.id,
      eventType: "REQUEST_CREATED",
      metadata: { mode: result.mode, isInstant: false, pricePerMinute: result.pricePerMinute, scheduledTime: result.scheduledTime }
    }
  });

  const user = await prisma.user.findUnique({ where: { id: userId } });
  await createNotification({
    userId: result.pandit.userId,
    title: "New Scheduled Consultation Request",
    body: `${user?.name || "A user"} scheduled a ${result.mode.toLowerCase()} session with you.`,
    type: "NEW_REQUEST",
    metadata: { consultationId: result.id, mode: result.mode }
  });

  return result;
}
