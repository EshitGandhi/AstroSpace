import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getOrCreatePanditSettings, getUTCForLocal } from "@/lib/services/availability";
import { cacheService } from "@/lib/services/redis";
import { OverrideType } from "@prisma/client";

export async function POST(req: NextRequest) {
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
    const { date, type, customSlots = [], customBreaks = [] } = body;

    if (!date || !type) {
      return NextResponse.json({ error: "date and type are required" }, { status: 400 });
    }

    const settings = await getOrCreatePanditSettings(profile.id);
    const timezone = settings.timezone;

    // Normalize date to 00:00 in Pandit's local timezone
    const localDateStart = getUTCForLocal(date, "00:00", timezone);
    const localDateEnd = new Date(localDateStart.getTime() + 24 * 60 * 60 * 1000);

    // 1. Conflict checking with existing bookings on this date
    const dayBookings = await prisma.consultation.findMany({
      where: {
        panditId: profile.id,
        status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] },
        scheduledTime: { gte: localDateStart, lt: localDateEnd }
      }
    });

    if (dayBookings.length > 0) {
      if (type === OverrideType.OFF || type === OverrideType.HOLIDAY) {
        return NextResponse.json({
          error: "Cannot set day off. There are active bookings on this date.",
          conflicts: dayBookings.map(b => ({
            id: b.id,
            scheduledTime: b.scheduledTime
          }))
        }, { status: 409 });
      }

      // If CUSTOM, ensure all existing bookings fall within the new custom slots and do not overlap custom breaks
      const conflicts = [];
      for (const booking of dayBookings) {
        const bStart = new Date(booking.scheduledTime!);
        const bDuration = booking.packageDuration || 30;
        const bEnd = new Date(bStart.getTime() + bDuration * 60 * 1000);

        const fits = customSlots.some((slot: any) => {
          const sStart = getUTCForLocal(date, slot.start, timezone);
          const sEnd = getUTCForLocal(date, slot.end, timezone);
          return bStart >= sStart && bEnd <= sEnd;
        });

        const overlapsBreak = customBreaks.some((brk: any) => {
          const bStartBrk = getUTCForLocal(date, brk.start, timezone);
          const bEndBrk = getUTCForLocal(date, brk.end, timezone);
          return bStart < bEndBrk && bEnd > bStartBrk;
        });

        if (!fits || overlapsBreak) {
          conflicts.push({
            id: booking.id,
            scheduledTime: booking.scheduledTime
          });
        }
      }

      if (conflicts.length > 0) {
        return NextResponse.json({
          error: "Custom slots conflict with existing bookings.",
          conflicts
        }, { status: 409 });
      }
    }

    // 2. Save/Upsert Override
    const override = await prisma.panditAvailabilityOverride.upsert({
      where: {
        panditId_date: {
          panditId: profile.id,
          date: localDateStart
        }
      },
      update: {
        type,
        customSlots,
        customBreaks
      },
      create: {
        panditId: profile.id,
        date: localDateStart,
        type,
        customSlots,
        customBreaks
      }
    });

    // Invalidate Slots Cache
    await cacheService.deletePattern(`pandit:slots:${profile.id}:*`);

    return NextResponse.json({ success: true, override });
  } catch (err) {
    console.error("[CREATE_OVERRIDE]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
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

    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date"); // YYYY-MM-DD

    if (!date) {
      return NextResponse.json({ error: "date parameter is required" }, { status: 400 });
    }

    const settings = await getOrCreatePanditSettings(profile.id);
    const timezone = settings.timezone;
    const localDateStart = getUTCForLocal(date, "00:00", timezone);

    await prisma.panditAvailabilityOverride.delete({
      where: {
        panditId_date: {
          panditId: profile.id,
          date: localDateStart
        }
      }
    });

    // Invalidate Slots Cache
    await cacheService.deletePattern(`pandit:slots:${profile.id}:*`);

    return NextResponse.json({ success: true, message: "Override removed successfully." });
  } catch (err: any) {
    if (err.code === "P2025") {
      return NextResponse.json({ success: true, message: "Override already removed." });
    }
    console.error("[DELETE_OVERRIDE]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
