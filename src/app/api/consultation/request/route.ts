import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { createConsultationRequest } from "@/lib/services/consultation";
import { createScheduledBooking } from "@/lib/services/booking";
import { cacheService } from "@/lib/services/redis";

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const {
      panditId,
      mode,
      isInstant,
      scheduledTime,
      packageId,
      duration,
      perMinutePrice,
      description
    } = body;

    if (!panditId || !mode) {
      return NextResponse.json({ error: "panditId and mode are required" }, { status: 400 });
    }

    if (!["CHAT", "VOICE", "VIDEO"].includes(mode)) {
      return NextResponse.json({ error: "Invalid mode" }, { status: 400 });
    }

    let consultation;

    if (isInstant === false) {
      // Use the double-booking safe transacted booking service for scheduled slots
      if (!scheduledTime) {
        return NextResponse.json({ error: "scheduledTime is required for scheduled bookings" }, { status: 400 });
      }

      consultation = await createScheduledBooking({
        userId: session.user.id,
        panditId,
        mode,
        startTime: new Date(scheduledTime),
        duration: duration || 30,
        pricePerMinute: perMinutePrice || 15,
        packageId,
        description
      });

      // Evict available slots cache for this Pandit
      await cacheService.deletePattern(`pandit:slots:${panditId}:*`);
    } else {
      // Call legacy instant chat/call creation
      consultation = await createConsultationRequest({
        userId: session.user.id,
        panditId,
        mode,
        isInstant: true,
        packageId,
        duration,
        perMinutePrice,
        description
      });
    }

    return NextResponse.json(consultation, { status: 201 });
  } catch (err: any) {
    const knownErrors: Record<string, { msg: string; status: number }> = {
      USER_HAS_ACTIVE_CONSULTATION: { msg: "You already have an active consultation request or session.", status: 409 },
      SLOT_ALREADY_BOOKED: { msg: "This slot has already been booked by another user.", status: 409 },
      INVALID_SLOT_TIME: { msg: "The selected time slot is outside the Pandit's available hours or overlaps with a break.", status: 400 },
      PANDIT_BUSY: { msg: "This pandit is currently in a session.", status: 409 },
      PANDIT_NOT_FOUND: { msg: "Pandit not found.", status: 404 },
      PANDIT_OFFLINE: { msg: "This pandit is currently offline.", status: 400 },
      INSUFFICIENT_BALANCE: { msg: "Insufficient wallet balance for this booking duration.", status: 402 },
    };

    const known = knownErrors[err.message];
    if (known) {
      return NextResponse.json({ error: known.msg }, { status: known.status });
    }

    console.error("Create consultation error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
