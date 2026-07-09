import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { generateAvailableSlots, getLocalDateString, getUTCForLocal } from "@/lib/services/availability";
import { cacheService } from "@/lib/services/redis";

export async function GET(
  req: NextRequest,
  { params }: { params: { panditId: string } }
) {
  try {
    const { panditId } = params;
    const { searchParams } = new URL(req.url);

    const duration = parseInt(searchParams.get("duration") || "30", 10);
    const startDateParam = searchParams.get("startDate"); // YYYY-MM-DD format

    // Verify pandit exists
    const pandit = await prisma.astrologerProfile.findUnique({
      where: { id: panditId }
    });

    if (!pandit) {
      return NextResponse.json({ error: "Pandit not found" }, { status: 404 });
    }

    // Resolve start date
    let startLocalDate: Date;
    if (startDateParam) {
      startLocalDate = new Date(startDateParam + "T00:00:00Z");
    } else {
      startLocalDate = new Date();
    }

    // Cache key construction
    const settings = await prisma.panditAvailabilitySettings.findUnique({
      where: { panditId }
    });
    const timezone = settings?.timezone || "Asia/Kolkata";
    const startDateStr = getLocalDateString(startLocalDate, timezone);
    const cacheKey = `pandit:slots:${panditId}:dur:${duration}:start:${startDateStr}`;

    // Try reading cache
    const cachedSlots = await cacheService.get<any>(cacheKey);
    if (cachedSlots) {
      return NextResponse.json(cachedSlots);
    }

    // Generate slots
    const result = await generateAvailableSlots({
      panditId,
      startDate: startLocalDate,
      daysCount: 7,
      durationMinutes: duration
    });

    // Save in cache with 10-minute TTL (600 seconds)
    await cacheService.set(cacheKey, result, 600);

    return NextResponse.json(result);
  } catch (err) {
    console.error("[GET_PANDIT_SLOTS]", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
