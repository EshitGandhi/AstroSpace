import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getOrCreatePanditSettings } from "@/lib/services/availability";
import { cacheService } from "@/lib/services/redis";
import { OverrideType } from "@prisma/client";

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();

    if (!session?.user?.id || session.user.role !== "ASTROLOGER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const profile = await prisma.astrologerProfile.findUnique({
      where: { userId: session.user.id },
      select: { id: true },
    });

    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    const settings = await getOrCreatePanditSettings(profile.id);
    
    // Fetch overrides from yesterday onwards
    const overrides = await prisma.panditAvailabilityOverride.findMany({
      where: {
        panditId: profile.id,
        date: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
      }
    });

    return NextResponse.json({ settings, overrides });
  } catch (err) {
    console.error("[GET_AVAILABILITY]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await getSession();

    if (!session?.user?.id || session.user.role !== "ASTROLOGER") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const profile = await prisma.astrologerProfile.findUnique({
      where: { userId: session.user.id },
      select: { id: true },
    });

    if (!profile) {
      return NextResponse.json({ error: "Profile not found" }, { status: 404 });
    }

    const body = await req.json();
    const {
      timezone,
      weeklySchedule,
      defaultBreaks,
      bufferTime,
      minBookingNotice,
      maxBookingWindow,
      overrides // Array of { date: string, type: "OFF"|"HOLIDAY"|"CUSTOM", customSlots: [], customBreaks: [] }
    } = body;

    // Run settings update and overrides upsert in transaction
    const result = await prisma.$transaction(async (tx) => {
      // 1. Upsert weekly settings
      const updatedSettings = await tx.panditAvailabilitySettings.upsert({
        where: { panditId: profile.id },
        update: {
          timezone: timezone || undefined,
          weeklySchedule: weeklySchedule || undefined,
          defaultBreaks: defaultBreaks || undefined,
          bufferTime: typeof bufferTime === "number" ? bufferTime : undefined,
          minBookingNotice: typeof minBookingNotice === "number" ? minBookingNotice : undefined,
          maxBookingWindow: typeof maxBookingWindow === "number" ? maxBookingWindow : undefined,
        },
        create: {
          panditId: profile.id,
          timezone: timezone || "Asia/Kolkata",
          weeklySchedule: weeklySchedule || {},
          defaultBreaks: defaultBreaks || [],
          bufferTime: typeof bufferTime === "number" ? bufferTime : 10,
          minBookingNotice: typeof minBookingNotice === "number" ? minBookingNotice : 60,
          maxBookingWindow: typeof maxBookingWindow === "number" ? maxBookingWindow : 7,
        }
      });

      // 2. Process overrides if provided
      if (Array.isArray(overrides)) {
        for (const ov of overrides) {
          const ovDate = new Date(ov.date);
          
          if (ov.type === "DELETE") {
            // Delete override if user removed exception (restoring default)
            await tx.panditAvailabilityOverride.deleteMany({
              where: {
                panditId: profile.id,
                date: ovDate
              }
            });
          } else {
            // Check conflicts with bookings before writing override
            const dayBookings = await tx.consultation.findMany({
              where: {
                panditId: profile.id,
                status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] },
                scheduledTime: {
                  gte: ovDate,
                  lt: new Date(ovDate.getTime() + 24 * 60 * 60 * 1000)
                }
              }
            });

            if (dayBookings.length > 0 && (ov.type === "OFF" || ov.type === "HOLIDAY")) {
              throw new Error(`CONFLICT_BOOKINGS_ON_${ov.date}`);
            }

            await tx.panditAvailabilityOverride.upsert({
              where: {
                panditId_date: {
                  panditId: profile.id,
                  date: ovDate
                }
              },
              update: {
                type: ov.type as OverrideType,
                customSlots: ov.customSlots || [],
                customBreaks: ov.customBreaks || []
              },
              create: {
                panditId: profile.id,
                date: ovDate,
                type: ov.type as OverrideType,
                customSlots: ov.customSlots || [],
                customBreaks: ov.customBreaks || []
              }
            });
          }
        }
      }

      return updatedSettings;
    });

    // Invalidate Slots Cache for this Pandit
    await cacheService.deletePattern(`pandit:slots:${profile.id}:*`);

    return NextResponse.json({ success: true, settings: result });
  } catch (err: any) {
    console.error("[UPDATE_AVAILABILITY]", err);
    if (err.message?.startsWith("CONFLICT_BOOKINGS_ON_")) {
      const dateStr = err.message.replace("CONFLICT_BOOKINGS_ON_", "");
      return NextResponse.json({ 
        error: `Cannot set day off on ${dateStr} due to active bookings. Please cancel or reschedule them first.` 
      }, { status: 409 });
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
