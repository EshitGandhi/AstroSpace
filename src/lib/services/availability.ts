import { prisma } from "@/lib/prisma";
import { OverrideType } from "@prisma/client";

interface TimeWindow {
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
}

interface Break {
  name: string;
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
}

interface DaySchedule {
  enabled: boolean;
  windows: TimeWindow[];
}

export interface Slot {
  start: Date;
  end: Date;
}

export interface DayAvailability {
  date: string; // YYYY-MM-DD
  status: "AVAILABLE" | "UNAVAILABLE" | "FULLY_BOOKED" | "OFF" | "HOLIDAY";
  slots: Slot[];
  workingWindows?: { start: string; end: string }[];
}

/**
 * Helper to convert local time parts in a specific timezone to a UTC Date.
 * Handles DST changes correctly using Intl.DateTimeFormat.
 */
export function getUTCForLocal(dateStr: string, timeStr: string, timezone: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);
  
  // Construct a tentative UTC date
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  
  // Find timezone offset
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    timeZoneName: "longOffset"
  });
  const parts = formatter.formatToParts(date);
  const tzOffsetPart = parts.find(p => p.type === "timeZoneName");
  
  if (tzOffsetPart) {
    const tzString = tzOffsetPart.value; // e.g. "GMT+5:30" or "GMT-4" or "GMT"
    const match = tzString.match(/GMT([+-])(\d+):?(\d+)?/);
    if (match) {
      const sign = match[1] === "+" ? -1 : 1;
      const hours = parseInt(match[2], 10);
      const minutes = match[3] ? parseInt(match[3], 10) : 0;
      const offsetMs = (hours * 60 + minutes) * 60 * 1000 * sign;
      return new Date(date.getTime() + offsetMs);
    }
  }
  return date;
}

/**
 * Helper to convert a UTC Date to a local date string (YYYY-MM-DD) in the target timezone.
 */
export function getLocalDateString(date: Date, timezone: string): string {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find(p => p.type === "year")?.value;
  const month = parts.find(p => p.type === "month")?.value;
  const day = parts.find(p => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Check if two intervals overlap.
 */
function isOverlapping(s1: Date, e1: Date, s2: Date, e2: Date): boolean {
  return s1 < e2 && e1 > s2;
}

/**
 * Fetch default schedule settings for a Pandit or create them if they do not exist.
 */
export async function getOrCreatePanditSettings(panditId: string) {
  let settings = await prisma.panditAvailabilitySettings.findUnique({
    where: { panditId }
  });

  if (!settings) {
    // Generate default settings
    const defaultSchedule = {
      monday: { enabled: true, windows: [{ start: "09:00", end: "13:00" }, { start: "15:00", end: "20:00" }] },
      tuesday: { enabled: true, windows: [{ start: "09:00", end: "13:00" }, { start: "15:00", end: "20:00" }] },
      wednesday: { enabled: false, windows: [] },
      thursday: { enabled: true, windows: [{ start: "09:00", end: "13:00" }, { start: "15:00", end: "20:00" }] },
      friday: { enabled: true, windows: [{ start: "09:00", end: "13:00" }, { start: "15:00", end: "20:00" }] },
      saturday: { enabled: true, windows: [{ start: "10:00", end: "18:00" }] },
      sunday: { enabled: false, windows: [] }
    };
    
    const defaultBreaks = [
      { name: "Lunch", start: "13:00", end: "14:00" },
      { name: "Puja", start: "17:00", end: "18:00" }
    ];

    settings = await prisma.panditAvailabilitySettings.create({
      data: {
        panditId,
        timezone: "Asia/Kolkata",
        weeklySchedule: defaultSchedule,
        defaultBreaks: defaultBreaks,
        bufferTime: 10,
        minBookingNotice: 60,
        maxBookingWindow: 7
      }
    });
  }

  return settings;
}

/**
 * Generate available consultation slots for a Pandit across a range of days.
 */
export async function generateAvailableSlots({
  panditId,
  startDate,
  daysCount = 7,
  durationMinutes = 30
}: {
  panditId: string;
  startDate: Date;
  daysCount?: number;
  durationMinutes?: number;
}) {
  const settings = await getOrCreatePanditSettings(panditId);
  const timezone = settings.timezone;
  const buffer = settings.bufferTime;
  const minNotice = settings.minBookingNotice;
  const maxWindow = settings.maxBookingWindow;

  // Define date bounds
  const startLocalStr = getLocalDateString(startDate, timezone);
  const startDateLocal = getUTCForLocal(startLocalStr, "00:00", timezone);
  const endDateLocal = new Date(startDateLocal.getTime() + daysCount * 24 * 60 * 60 * 1000);

  // Fetch overrides and existing bookings in bulk
  const [overrides, consultations] = await Promise.all([
    prisma.panditAvailabilityOverride.findMany({
      where: {
        panditId,
        date: { gte: startDateLocal, lt: endDateLocal }
      }
    }),
    prisma.consultation.findMany({
      where: {
        panditId,
        status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] },
        scheduledTime: { gte: startDateLocal, lt: endDateLocal }
      }
    })
  ]);

  // Map overrides by date string (YYYY-MM-DD)
  const overridesMap = new Map(
    overrides.map(o => [getLocalDateString(o.date, timezone), o])
  );

  const availabilityList: DayAvailability[] = [];
  let firstAvailableSlot: Slot | null = null;

  // Generate slots for each day in range
  for (let i = 0; i < daysCount; i++) {
    const currentDay = new Date(startDateLocal.getTime() + i * 24 * 60 * 60 * 1000);
    const dateStr = getLocalDateString(currentDay, timezone);
    const override = overridesMap.get(dateStr);

    let workingWindows: TimeWindow[] = [];
    let breaks: Break[] = [];

    // 1. Check overrides
    if (override) {
      if (override.type === OverrideType.OFF || override.type === OverrideType.HOLIDAY) {
        availabilityList.push({
          date: dateStr,
          status: override.type === OverrideType.OFF ? "UNAVAILABLE" : "HOLIDAY",
          slots: []
        });
        continue;
      }
      workingWindows = (override.customSlots as any) || [];
      breaks = (override.customBreaks as any) || [];
    } else {
      // Use default weekly schedule
      const weekday = currentDay.toLocaleDateString("en-US", { weekday: "long", timeZone: timezone }).toLowerCase();
      const weeklySchedule = settings.weeklySchedule as any;
      const dayConfig = weeklySchedule[weekday] as DaySchedule;

      if (!dayConfig || !dayConfig.enabled) {
        availabilityList.push({
          date: dateStr,
          status: "UNAVAILABLE",
          slots: []
        });
        continue;
      }
      workingWindows = dayConfig.windows;
      breaks = (settings.defaultBreaks as any) || [];
    }

    // Existing bookings for this day
    const dayBookings = consultations
      .filter(c => c.scheduledTime && getLocalDateString(c.scheduledTime, timezone) === dateStr)
      .map(c => {
        const start = new Date(c.scheduledTime!);
        const duration = c.packageDuration || 30;
        return {
          start,
          end: new Date(start.getTime() + duration * 60 * 1000)
        };
      });

    const daySlots: Slot[] = [];

    // 2. Generate slots within working windows
    for (const window of workingWindows) {
      const windowStart = getUTCForLocal(dateStr, window.start, timezone);
      const windowEnd = getUTCForLocal(dateStr, window.end, timezone);
      let cursor = new Date(windowStart.getTime());

      while (cursor.getTime() + durationMinutes * 60 * 1000 <= windowEnd.getTime()) {
        const slotStart = new Date(cursor.getTime());
        const slotEnd = new Date(cursor.getTime() + durationMinutes * 60 * 1000);

        // Validation Checks
        const isNotExpired = slotStart.getTime() > Date.now() + minNotice * 60 * 1000;
        const withinMaxWindow = slotStart.getTime() <= Date.now() + maxWindow * 24 * 60 * 60 * 1000;
        
        // Break Check
        const overlapsBreak = breaks.some(b => {
          const bStart = getUTCForLocal(dateStr, b.start, timezone);
          const bEnd = getUTCForLocal(dateStr, b.end, timezone);
          return isOverlapping(slotStart, slotEnd, bStart, bEnd);
        });

        // Booking Check
        const overlapsBooking = dayBookings.some(b => 
          isOverlapping(slotStart, slotEnd, b.start, b.end)
        );

        if (isNotExpired && withinMaxWindow && !overlapsBreak && !overlapsBooking) {
          const slot = { start: slotStart, end: slotEnd };
          daySlots.push(slot);
          if (!firstAvailableSlot) {
            firstAvailableSlot = slot;
          }
        }

        // Advance cursor by slot duration + buffer
        cursor = new Date(slotEnd.getTime() + buffer * 60 * 1000);
      }
    }

    availabilityList.push({
      date: dateStr,
      status: daySlots.length > 0 ? "AVAILABLE" : (dayBookings.length > 0 ? "FULLY_BOOKED" : "UNAVAILABLE"),
      slots: daySlots,
      workingWindows: workingWindows.map(w => ({ start: w.start, end: w.end }))
    });
  }

  // 3. Recommendation logic for Next Available Slot
  let nextAvailableSlot: Slot | null = firstAvailableSlot;
  if (!nextAvailableSlot) {
    // Scan ahead up to 30 days
    nextAvailableSlot = await scanForwardForSlot(panditId, endDateLocal, timezone, durationMinutes);
  }

  return {
    panditId,
    timezone,
    duration: durationMinutes,
    bufferTime: buffer,
    availability: availabilityList,
    nextAvailableSlot
  };
}

/**
 * Scan forward starting from a date up to 30 days to find the first available slot.
 */
async function scanForwardForSlot(
  panditId: string,
  startSearch: Date,
  timezone: string,
  durationMinutes: number
): Promise<Slot | null> {
  const maxScanDays = 30;
  let cursorDate = new Date(startSearch.getTime());

  for (let i = 0; i < maxScanDays; i++) {
    const res = await generateAvailableSlots({
      panditId,
      startDate: cursorDate,
      daysCount: 1,
      durationMinutes
    });
    const dayData = res.availability[0];
    if (dayData && dayData.slots.length > 0) {
      return dayData.slots[0];
    }
    cursorDate = new Date(cursorDate.getTime() + 24 * 60 * 60 * 1000);
  }

  return null;
}

/**
 * Validate if a proposed slot is available for booking.
 */
export async function validateSlotAvailability(
  panditId: string,
  startTime: Date,
  durationMinutes: number
): Promise<boolean> {
  const settings = await getOrCreatePanditSettings(panditId);
  const timezone = settings.timezone;

  const dateStr = getLocalDateString(startTime, timezone);
  const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);

  // Fetch overrides and consultations for this single day
  const startOfDayLocal = getUTCForLocal(dateStr, "00:00", timezone);
  const endOfDayLocal = new Date(startOfDayLocal.getTime() + 24 * 60 * 60 * 1000);

  const [override, consultations] = await Promise.all([
    prisma.panditAvailabilityOverride.findUnique({
      where: {
        panditId_date: { panditId, date: startOfDayLocal }
      }
    }),
    prisma.consultation.findMany({
      where: {
        panditId,
        status: { in: ["PENDING", "ACCEPTED", "WAITING", "ONGOING"] },
        scheduledTime: { gte: startOfDayLocal, lt: endOfDayLocal }
      }
    })
  ]);

  let workingWindows: TimeWindow[] = [];
  let breaks: Break[] = [];

  // Check override precedence
  if (override) {
    if (override.type === OverrideType.OFF || override.type === OverrideType.HOLIDAY) {
      return false;
    }
    workingWindows = (override.customSlots as any) || [];
    breaks = (override.customBreaks as any) || [];
  } else {
    // Default weekly schedule
    const weekday = startTime.toLocaleDateString("en-US", { weekday: "long", timeZone: timezone }).toLowerCase();
    const weeklySchedule = settings.weeklySchedule as any;
    const dayConfig = weeklySchedule[weekday] as DaySchedule;

    if (!dayConfig || !dayConfig.enabled) {
      return false;
    }
    workingWindows = dayConfig.windows;
    breaks = (settings.defaultBreaks as any) || [];
  }

  // Check if slot falls completely within one of the working windows
  const fitsInWindow = workingWindows.some(window => {
    const windowStart = getUTCForLocal(dateStr, window.start, timezone);
    const windowEnd = getUTCForLocal(dateStr, window.end, timezone);
    return startTime >= windowStart && endTime <= windowEnd;
  });

  if (!fitsInWindow) return false;

  // Check if slot overlaps with breaks
  const overlapsBreak = breaks.some(b => {
    const bStart = getUTCForLocal(dateStr, b.start, timezone);
    const bEnd = getUTCForLocal(dateStr, b.end, timezone);
    return isOverlapping(startTime, endTime, bStart, bEnd);
  });

  if (overlapsBreak) return false;

  // Check if slot overlaps with existing active bookings
  const overlapsBooking = consultations.some(c => {
    if (!c.scheduledTime) return false;
    const bStart = new Date(c.scheduledTime);
    const bDuration = c.packageDuration || 30;
    const bEnd = new Date(bStart.getTime() + bDuration * 60 * 1000);
    return isOverlapping(startTime, endTime, bStart, bEnd);
  });

  if (overlapsBooking) return false;

  // Notice and window validations
  const isNotExpired = startTime.getTime() > Date.now() + settings.minBookingNotice * 60 * 1000;
  const withinMaxWindow = startTime.getTime() <= Date.now() + settings.maxBookingWindow * 24 * 60 * 60 * 1000;

  return isNotExpired && withinMaxWindow;
}
