import { describe, it, expect, vi, beforeEach } from "vitest";
import { generateAvailableSlots, getUTCForLocal } from "../availability";
import { prisma } from "@/lib/prisma";

// Mock the prisma client
vi.mock("@/lib/prisma", () => ({
  prisma: {
    panditAvailabilitySettings: {
      findUnique: vi.fn()
    },
    panditAvailabilityOverride: {
      findMany: vi.fn(),
      findUnique: vi.fn()
    },
    consultation: {
      findMany: vi.fn()
    }
  }
}));

describe("Pandit Availability Slots Generation Service", () => {
  const mockPanditId = "pandit_123";
  const timezone = "Asia/Kolkata";

  const mockSettings = {
    id: "settings_1",
    panditId: mockPanditId,
    timezone,
    weeklySchedule: {
      monday: { enabled: true, windows: [{ start: "09:00", end: "12:00" }] }, // 3 hours window
      tuesday: { enabled: true, windows: [{ start: "09:00", end: "12:00" }] },
      wednesday: { enabled: false, windows: [] },
      thursday: { enabled: false, windows: [] },
      friday: { enabled: false, windows: [] },
      saturday: { enabled: false, windows: [] },
      sunday: { enabled: false, windows: [] }
    },
    defaultBreaks: [
      { name: "Tea Break", start: "10:00", end: "10:30" }
    ],
    bufferTime: 10,
    minBookingNotice: 0, // no notice needed for test
    maxBookingWindow: 30
  };

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("should generate available slots based on weekly schedule and filter out breaks", async () => {
    // Mock settings retrieval
    vi.mocked(prisma.panditAvailabilitySettings.findUnique).mockResolvedValue(mockSettings as any);
    
    // Mock no overrides and no bookings
    vi.mocked(prisma.panditAvailabilityOverride.findMany).mockResolvedValue([]);
    vi.mocked(prisma.consultation.findMany).mockResolvedValue([]);

    // Monday: July 6, 2026
    const startDate = new Date("2026-07-06T00:00:00Z");

    const result = await generateAvailableSlots({
      panditId: mockPanditId,
      startDate,
      daysCount: 1, // Only check Monday
      durationMinutes: 30
    });

    expect(result.availability).toHaveLength(1);
    const mondayAvail = result.availability[0];
    expect(mondayAvail.status).toBe("AVAILABLE");

    // Total Monday slots should exclude Tea Break (10:00 - 10:30)
    // 09:00 - 09:30 (Slot 1)
    // 09:30 - 10:00 + 10m buffer = 10:10 (Overlaps Tea Break till 10:30, so omitted)
    // 10:10 - 10:40 (Overlaps Tea Break till 10:30, so omitted)
    // Tea Break ends 10:30.
    // Next possible start:
    // Slot 2: 10:40 - 11:10 (since 09:30-10:00 ends at 10:00, next is 10:10 (invalid), next is 10:50? Wait, let's trace cursor:
    // cursor starts 09:00:
    // - Slot 1: 09:00 - 09:30. Cursor becomes 09:40.
    // - Tentative: 09:40 - 10:10. Overlaps Tea Break (10:00 - 10:30)? Yes, 09:40 < 10:30 && 10:10 > 10:00. Omitted!
    // - Next loop cursor becomes 10:20.
    // - Tentative: 10:20 - 10:50. Overlaps Tea Break (10:00 - 10:30)? Yes, 10:20 < 10:30 && 10:50 > 10:00. Omitted!
    // - Next loop cursor becomes 11:00.
    // - Tentative: 11:00 - 11:30. Overlaps break? No. Added!
    // - Next loop cursor becomes 11:40.
    // - Tentative: 11:40 - 12:10. Exceeds window end 12:00. Omitted!
    // So we expect 2 slots: 09:00 - 09:30 and 11:00 - 11:30.
    expect(mondayAvail.slots).toHaveLength(2);
    
    // Check first slot (09:00 local IST = 03:30 UTC)
    const firstSlot = mondayAvail.slots[0];
    expect(firstSlot.start.toISOString()).toContain("T03:30:00.000Z");
    expect(firstSlot.end.toISOString()).toContain("T04:00:00.000Z");

    // Check second slot (11:00 local IST = 05:30 UTC)
    const secondSlot = mondayAvail.slots[1];
    expect(secondSlot.start.toISOString()).toContain("T05:30:00.000Z");
    expect(secondSlot.end.toISOString()).toContain("T06:00:00.000Z");
  });

  it("should filter out slots that overlap with existing bookings", async () => {
    vi.mocked(prisma.panditAvailabilitySettings.findUnique).mockResolvedValue(mockSettings as any);
    vi.mocked(prisma.panditAvailabilityOverride.findMany).mockResolvedValue([]);
    
    // Monday 09:00 - 09:30 IST is already booked
    const mockBooking = {
      id: "booking_1",
      panditId: mockPanditId,
      status: "PENDING",
      scheduledTime: getUTCForLocal("2026-07-06", "09:00", timezone),
      packageDuration: 30
    };
    vi.mocked(prisma.consultation.findMany).mockResolvedValue([mockBooking as any]);

    const startDate = new Date("2026-07-06T00:00:00Z");

    const result = await generateAvailableSlots({
      panditId: mockPanditId,
      startDate,
      daysCount: 1,
      durationMinutes: 30
    });

    // 09:00 - 09:30 is booked, so only 11:00 - 11:30 slot remains!
    expect(result.availability[0].slots).toHaveLength(1);
    expect(result.availability[0].slots[0].start.toISOString()).toContain("T05:30:00.000Z");
  });

  it("should respect date-specific overrides (Holiday/Off)", async () => {
    vi.mocked(prisma.panditAvailabilitySettings.findUnique).mockResolvedValue(mockSettings as any);
    vi.mocked(prisma.consultation.findMany).mockResolvedValue([]);

    // Set Monday July 6, 2026 as HOLIDAY override
    const mockOverride = {
      id: "override_1",
      panditId: mockPanditId,
      date: getUTCForLocal("2026-07-06", "00:00", timezone),
      type: "HOLIDAY",
      customSlots: [],
      customBreaks: []
    };
    vi.mocked(prisma.panditAvailabilityOverride.findMany).mockResolvedValue([mockOverride as any]);

    const startDate = new Date("2026-07-06T00:00:00Z");

    const result = await generateAvailableSlots({
      panditId: mockPanditId,
      startDate,
      daysCount: 1,
      durationMinutes: 30
    });

    expect(result.availability[0].status).toBe("HOLIDAY");
    expect(result.availability[0].slots).toHaveLength(0);
  });
});
