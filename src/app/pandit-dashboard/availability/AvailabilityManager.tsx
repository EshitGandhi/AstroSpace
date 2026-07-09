"use client";

import { useState, useEffect } from "react";
import { format, addDays, startOfToday } from "date-fns";
import { Loader2, Save, Plus, Trash2, Calendar, Clock, Settings, ToggleLeft, ToggleRight, CheckSquare, Square, Info, ShieldAlert } from "lucide-react";
import toast from "react-hot-toast";

interface TimeWindow {
  start: string;
  end: string;
}

interface Break {
  name: string;
  start: string;
  end: string;
}

export default function AvailabilityManager() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  
  // Weekly default settings state
  const [weeklySchedule, setWeeklySchedule] = useState<any>({});
  const [defaultBreaks, setDefaultBreaks] = useState<Break[]>([]);
  const [bufferTime, setBufferTime] = useState(10);
  const [minBookingNotice, setMinBookingNotice] = useState(60);
  const [maxBookingWindow, setMaxBookingWindow] = useState(7);
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  // Date-specific overrides state: Record<"YYYY-MM-DD", { type: "OFF"|"HOLIDAY"|"CUSTOM", customSlots: TimeWindow[], customBreaks: Break[] }>
  const [overrides, setOverrides] = useState<Record<string, any>>({});
  // Track initial overrides keys to identify deleted exceptions
  const [initialOverridesKeys, setInitialOverridesKeys] = useState<string[]>([]);

  // Selected date & section focus
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [showWeeklySettings, setShowWeeklySettings] = useState(false);

  // Time picker input fields for overrides
  const [newCustomStart, setNewCustomStart] = useState("");
  const [newCustomEnd, setNewCustomEnd] = useState("");

  // Time picker input fields for weekly defaults
  const [selectedWeeklyDay, setSelectedWeeklyDay] = useState<string>("monday");
  const [newWeeklyStart, setNewWeeklyStart] = useState("");
  const [newWeeklyEnd, setNewWeeklyEnd] = useState("");

  // Build the next 7 days list
  const today = startOfToday();
  const next7Days = Array.from({ length: 7 }).map((_, i) => {
    const d = addDays(today, i);
    return {
      dateObj: d,
      key: format(d, "yyyy-MM-dd"),
      label: format(d, "EEE, MMM d"),
      weekday: format(d, "eeee").toLowerCase() // "monday", etc.
    };
  });

  useEffect(() => {
    const fetchAvailability = async () => {
      try {
        const res = await fetch("/api/astrologer/availability");
        if (res.ok) {
          const data = await res.json();
          const settings = data.settings || {};
          
          setWeeklySchedule(settings.weeklySchedule || {});
          setDefaultBreaks(settings.defaultBreaks || []);
          setBufferTime(settings.bufferTime ?? 10);
          setMinBookingNotice(settings.minBookingNotice ?? 60);
          setMaxBookingWindow(settings.maxBookingWindow ?? 7);
          setTimezone(settings.timezone || "Asia/Kolkata");

          // Process overrides
          const ovs: Record<string, any> = {};
          const ovsKeys: string[] = [];
          if (Array.isArray(data.overrides)) {
            data.overrides.forEach((o: any) => {
              // Normalize ISO string date to YYYY-MM-DD
              const key = o.date.split("T")[0];
              ovs[key] = {
                type: o.type,
                customSlots: o.customSlots || [],
                customBreaks: o.customBreaks || []
              };
              ovsKeys.push(key);
            });
          }
          setOverrides(ovs);
          setInitialOverridesKeys(ovsKeys);
        }
      } catch (error) {
        console.error("Failed to fetch availability settings", error);
        toast.error("Failed to load availability settings.");
      } finally {
        setLoading(false);
      }
    };
    fetchAvailability();
    setSelectedDate(next7Days[0].key);
  }, []);

  // Format YYYY-MM-DD into readable date
  const formatFriendlyDate = (dateStr: string) => {
    if (!dateStr) return "";
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  };

  // Check if two time ranges overlap
  const isTimeOverlapping = (start1: string, end1: string, start2: string, end2: string) => {
    const s1 = parseInt(start1.replace(":", ""), 10);
    const e1 = parseInt(end1.replace(":", ""), 10);
    const s2 = parseInt(start2.replace(":", ""), 10);
    const e2 = parseInt(end2.replace(":", ""), 10);
    return s1 < e2 && e1 > s2;
  };

  // Add a custom time window to an override date
  const handleAddCustomWindow = () => {
    if (!newCustomStart || !newCustomEnd) {
      toast.error("Please pick both start and end times.");
      return;
    }
    if (newCustomStart >= newCustomEnd) {
      toast.error("End time must be after start time.");
      return;
    }

    const currentOverride = overrides[selectedDate] || { type: "CUSTOM", customSlots: [], customBreaks: [] };
    const windows = currentOverride.customSlots || [];
    
    // Check overlap
    const hasOverlap = windows.some((w: TimeWindow) => 
      isTimeOverlapping(newCustomStart, newCustomEnd, w.start, w.end)
    );

    if (hasOverlap) {
      toast.error("This window overlaps with an existing time slot.");
      return;
    }

    const updatedSlots = [...windows, { start: newCustomStart, end: newCustomEnd }].sort((a, b) => 
      a.start.localeCompare(b.start)
    );

    setOverrides(prev => ({
      ...prev,
      [selectedDate]: {
        ...currentOverride,
        type: "CUSTOM",
        customSlots: updatedSlots
      }
    }));

    setNewCustomStart("");
    setNewCustomEnd("");
  };

  // Remove a custom time window from an override
  const handleRemoveCustomWindow = (index: number) => {
    const currentOverride = overrides[selectedDate];
    if (!currentOverride) return;

    const slots = currentOverride.customSlots || [];
    const updatedSlots = slots.filter((_: any, idx: number) => idx !== index);

    setOverrides(prev => ({
      ...prev,
      [selectedDate]: {
        ...currentOverride,
        customSlots: updatedSlots
      }
    }));
  };

  // Add a default weekly schedule window
  const handleAddWeeklyWindow = () => {
    if (!newWeeklyStart || !newWeeklyEnd) {
      toast.error("Please pick both start and end times.");
      return;
    }
    if (newWeeklyStart >= newWeeklyEnd) {
      toast.error("End time must be after start time.");
      return;
    }

    const dayConfig = weeklySchedule[selectedWeeklyDay] || { enabled: true, windows: [] };
    const windows = dayConfig.windows || [];

    const hasOverlap = windows.some((w: TimeWindow) => 
      isTimeOverlapping(newWeeklyStart, newWeeklyEnd, w.start, w.end)
    );

    if (hasOverlap) {
      toast.error("This window overlaps with an existing time slot.");
      return;
    }

    const updatedSlots = [...windows, { start: newWeeklyStart, end: newWeeklyEnd }].sort((a, b) => 
      a.start.localeCompare(b.start)
    );

    setWeeklySchedule((prev: any) => ({
      ...prev,
      [selectedWeeklyDay]: {
        ...dayConfig,
        enabled: true,
        windows: updatedSlots
      }
    }));

    setNewWeeklyStart("");
    setNewWeeklyEnd("");
  };

  // Remove a default weekly schedule window
  const handleRemoveWeeklyWindow = (dayName: string, index: number) => {
    const dayConfig = weeklySchedule[dayName];
    if (!dayConfig) return;

    const slots = dayConfig.windows || [];
    const updatedSlots = slots.filter((_: any, idx: number) => idx !== index);

    setWeeklySchedule((prev: any) => ({
      ...prev,
      [dayName]: {
        ...dayConfig,
        windows: updatedSlots
      }
    }));
  };

  // Toggle leave status for a specific date
  const handleToggleLeave = (checked: boolean) => {
    if (checked) {
      // Mark as Leave (type OFF)
      setOverrides(prev => ({
        ...prev,
        [selectedDate]: {
          type: "OFF",
          customSlots: [],
          customBreaks: []
        }
      }));
    } else {
      // Revert to weekly defaults (remove override key)
      setOverrides(prev => {
        const copy = { ...prev };
        delete copy[selectedDate];
        return copy;
      });
    }
  };

  // Toggle custom hours for a specific date
  const handleToggleCustomHours = (checked: boolean) => {
    if (checked) {
      // Set to CUSTOM hours override
      const defaultSlotsForWeekday = weeklySchedule[next7Days.find(d => d.key === selectedDate)!.weekday]?.windows || [];
      setOverrides(prev => ({
        ...prev,
        [selectedDate]: {
          type: "CUSTOM",
          customSlots: [...defaultSlotsForWeekday],
          customBreaks: []
        }
      }));
    } else {
      // Revert to weekly defaults
      setOverrides(prev => {
        const copy = { ...prev };
        delete copy[selectedDate];
        return copy;
      });
    }
  };

  // Save weekly settings and overrides transactionally
  const handleSaveAllAvailability = async () => {
    setSaving(true);
    setMessage("");

    try {
      // Construct list of overrides to write or delete
      const overridesPayload: any[] = [];

      // Find deleted overrides (present in initial overrides but not in current overrides state)
      initialOverridesKeys.forEach(k => {
        if (!overrides[k]) {
          overridesPayload.push({
            date: k,
            type: "DELETE"
          });
        }
      });

      // Add active overrides
      Object.keys(overrides).forEach(k => {
        overridesPayload.push({
          date: k,
          type: overrides[k].type,
          customSlots: overrides[k].customSlots || [],
          customBreaks: overrides[k].customBreaks || []
        });
      });

      const payload = {
        timezone,
        weeklySchedule,
        defaultBreaks,
        bufferTime,
        minBookingNotice,
        maxBookingWindow,
        overrides: overridesPayload
      };

      const res = await fetch("/api/astrologer/availability", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to save availability settings.");
      }

      toast.success("Availability settings and exceptions saved successfully!");
      // Update initial overrides trackers
      const newKeys = Object.keys(overrides);
      setInitialOverridesKeys(newKeys);
    } catch (err: any) {
      setMessage(err.message || "An error occurred while saving.");
      toast.error(err.message || "Failed to save.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-3 p-8 font-bold text-ink">
        <Loader2 className="w-6 h-6 animate-spin text-bhagva" /> 
        Loading your availability settings...
      </div>
    );
  }

  // Get selected day override details
  const selectedDayOverride = overrides[selectedDate];
  const isSelectedOnLeave = selectedDayOverride?.type === "OFF" || selectedDayOverride?.type === "HOLIDAY";
  const isSelectedOnCustomHours = selectedDayOverride?.type === "CUSTOM";
  
  // Get weekly default schedule details for current day
  const selectedDayMetadata = next7Days.find(d => d.key === selectedDate);
  const weekdayName = selectedDayMetadata?.weekday || "";
  const weeklyDayConfig = weeklySchedule[weekdayName] || { enabled: false, windows: [] };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {message && (
        <div className="p-4 rounded-2xl text-sm bg-red-50 text-red-700 border border-red-200 flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 flex-shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {/* Main Grid: Days Navigation & Details Panel */}
      <div className="flex flex-col lg:flex-row gap-8">
        
        {/* LEFT COLUMN: 7 Days Exception List & Default schedule button */}
        <div className="w-full lg:w-1/3 space-y-4">
          <button
            type="button"
            onClick={() => {
              setShowWeeklySettings(true);
              setMessage("");
            }}
            className={`w-full flex items-center gap-3 p-4 rounded-2xl border text-left font-black transition-all shadow-sm ${
              showWeeklySettings 
                ? "border-bhagva bg-bhagva/5 text-bhagva"
                : "bg-white text-ink border-ink/10 hover:border-bhagva/30"
            }`}
          >
            <Settings className="w-5 h-5" />
            Default Weekly Schedule
          </button>

          <div className="h-[2px] bg-ink/5" />

          <h3 className="font-black font-heading text-base text-ink/70 flex items-center gap-2 uppercase tracking-wider pl-1">
            <Calendar className="w-5 h-5 text-bhagva" />
            Exceptions (Next 7 Days)
          </h3>

          <div className="flex flex-col gap-2">
            {next7Days.map((day) => {
              const isActive = !showWeeklySettings && selectedDate === day.key;
              const dayOverride = overrides[day.key];
              const isLeave = dayOverride?.type === "OFF" || dayOverride?.type === "HOLIDAY";
              const isCustom = dayOverride?.type === "CUSTOM";
              
              let statusLabel = "Weekly Defaults";
              let statusStyle = "bg-ink/5 text-ink/60";
              if (isLeave) {
                statusLabel = "Leave / Off";
                statusStyle = "bg-red-100 text-red-700 font-bold";
              } else if (isCustom) {
                const count = dayOverride.customSlots?.length || 0;
                statusLabel = `${count} custom windows`;
                statusStyle = "bg-blue-100 text-blue-700 font-bold";
              } else {
                const defaultDay = weeklySchedule[day.weekday];
                if (defaultDay && defaultDay.enabled && defaultDay.windows.length > 0) {
                  statusLabel = "Available";
                  statusStyle = "bg-green-100 text-green-700 font-bold";
                } else {
                  statusLabel = "Unavailable";
                  statusStyle = "bg-gray-100 text-gray-500";
                }
              }

              return (
                <button
                  key={day.key}
                  onClick={() => {
                    setSelectedDate(day.key);
                    setShowWeeklySettings(false);
                    setMessage("");
                  }}
                  className={`flex items-center justify-between p-4 rounded-xl transition-all border text-left ${
                    isActive 
                      ? "bg-bhagva text-white shadow-md border-bhagva font-bold" 
                      : "bg-white text-ink border-ink/10 hover:border-bhagva/40"
                  }`}
                >
                  <span className="font-semibold">{day.label}</span>
                  <span className={`text-[10px] px-2 py-1 rounded-full uppercase tracking-wide ${isActive ? "bg-white/20 text-white" : statusStyle}`}>
                    {statusLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT COLUMN: Configuration Details Panel */}
        <div className="w-full lg:w-2/3 bg-white border border-ink/10 rounded-3xl p-6 shadow-sm">
          
          {showWeeklySettings ? (
            /* ========================================================================= */
            /* VIEW A: Default Weekly Schedule Config                                    */
            /* ========================================================================= */
            <div className="space-y-6">
              <div>
                <h3 className="font-black font-heading text-2xl text-ink">Default Weekly Schedule</h3>
                <p className="text-xs text-ink/50 mt-1">Define your standard recurring weekly schedule. These settings repeat automatically unless overridden.</p>
              </div>

              {/* Grid: Mon - Sun weekly default slots */}
              <div className="space-y-4">
                {Object.keys(weeklySchedule).map((dayName) => {
                  const dayConfig = weeklySchedule[dayName];
                  const isDayEnabled = dayConfig.enabled;
                  const windows = dayConfig.windows || [];
                  const isDaySelected = selectedWeeklyDay === dayName;

                  return (
                    <div 
                      key={dayName}
                      className={`p-4 rounded-2xl border transition-all ${
                        isDaySelected ? "border-bhagva/40 bg-orange-50/20" : "border-ink/5 bg-cream-tint/20"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setWeeklySchedule((prev: any) => ({
                                ...prev,
                                [dayName]: {
                                  ...dayConfig,
                                  enabled: !isDayEnabled
                                }
                              }));
                            }}
                            className="text-bhagva hover:scale-105 transition-transform"
                          >
                            {isDayEnabled ? (
                              <ToggleRight className="w-8 h-8 text-bhagva" />
                            ) : (
                              <ToggleLeft className="w-8 h-8 text-ink/30" />
                            )}
                          </button>
                          <span className={`font-black text-base capitalize ${isDayEnabled ? "text-ink" : "text-ink/40 line-through"}`}>
                            {dayName}
                          </span>
                        </div>

                        {isDayEnabled && (
                          <button
                            type="button"
                            onClick={() => setSelectedWeeklyDay(dayName)}
                            className="text-xs font-bold text-bhagva hover:underline"
                          >
                            Manage Shift Windows
                          </button>
                        )}
                      </div>

                      {/* Working windows display */}
                      {isDayEnabled && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {windows.length === 0 ? (
                            <span className="text-xs text-ink/40 italic pl-1">No windows configured. Click 'Manage Shift Windows' to add one.</span>
                          ) : (
                            windows.map((w: TimeWindow, idx: number) => (
                              <span 
                                key={idx} 
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-ink/10 text-xs font-bold text-ink"
                              >
                                <Clock className="w-3.5 h-3.5 text-bhagva" />
                                {w.start} - {w.end}
                                <button
                                  type="button"
                                  onClick={() => handleRemoveWeeklyWindow(dayName, idx)}
                                  className="text-red-500 hover:text-red-700 font-bold ml-1 text-sm"
                                >
                                  ×
                                </button>
                              </span>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Quick Add Window Form for Selected Day */}
              {weeklySchedule[selectedWeeklyDay]?.enabled && (
                <div className="bg-cream/40 p-4 border border-ink/5 rounded-2xl space-y-3">
                  <span className="text-xs font-black text-ink/60 uppercase block">
                    Add Available Window to Default {selectedWeeklyDay}
                  </span>
                  <div className="flex flex-col sm:flex-row items-end gap-3">
                    <div className="w-full">
                      <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">Start Time</label>
                      <input 
                        type="time" 
                        value={newWeeklyStart}
                        onChange={(e) => setNewWeeklyStart(e.target.value)}
                        className="w-full px-4 py-2 rounded-xl border border-ink/10 bg-white text-sm outline-none focus:border-bhagva" 
                      />
                    </div>
                    <div className="w-full">
                      <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">End Time</label>
                      <input 
                        type="time" 
                        value={newWeeklyEnd}
                        onChange={(e) => setNewWeeklyEnd(e.target.value)}
                        className="w-full px-4 py-2 rounded-xl border border-ink/10 bg-white text-sm outline-none focus:border-bhagva" 
                      />
                    </div>
                    <button 
                      type="button"
                      onClick={handleAddWeeklyWindow}
                      className="w-full sm:w-auto px-6 py-2 bg-bhagva text-white font-bold text-sm rounded-xl shadow-sm hover:bg-bhagva/90 flex items-center justify-center gap-1"
                    >
                      <Plus className="w-4 h-4" /> Add
                    </button>
                  </div>
                </div>
              )}

              {/* Availability metadata / constraints */}
              <div className="grid grid-cols-3 gap-4 bg-cream-tint/20 border border-ink/5 p-4 rounded-2xl">
                <div>
                  <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">Buffer Time (Mins)</label>
                  <input
                    type="number"
                    value={bufferTime}
                    onChange={(e) => setBufferTime(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-ink/10 text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">Min Notice (Mins)</label>
                  <input
                    type="number"
                    value={minBookingNotice}
                    onChange={(e) => setMinBookingNotice(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-ink/10 text-sm outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">Max Window (Days)</label>
                  <input
                    type="number"
                    value={maxBookingWindow}
                    onChange={(e) => setMaxBookingWindow(parseInt(e.target.value) || 1)}
                    className="w-full px-3 py-2 rounded-xl border border-ink/10 text-sm outline-none"
                  />
                </div>
              </div>
            </div>
          ) : (
            /* ========================================================================= */
            /* VIEW B: Date-Specific Overrides / Exceptions                              */
            /* ========================================================================= */
            <div className="space-y-6">
              <div>
                <h3 className="font-black font-heading text-2xl text-ink">
                  Schedule for {formatFriendlyDate(selectedDate)}
                </h3>
                <p className="text-xs text-ink/50 mt-1">Manage overrides or apply leaves for this specific day. Exception configurations override weekly defaults.</p>
              </div>

              {/* Selection cards: Leave Checkbox & Custom Working Hours */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* 1. Leave Checkbox */}
                <button
                  type="button"
                  onClick={() => handleToggleLeave(!isSelectedOnLeave)}
                  className={`p-5 rounded-2xl border-2 text-left transition-all flex items-start gap-4 ${
                    isSelectedOnLeave
                      ? "border-red-500 bg-red-50/30"
                      : "border-ink/10 hover:border-red-500/30 bg-white"
                  }`}
                >
                  <span className="mt-0.5">
                    {isSelectedOnLeave ? (
                      <CheckSquare className="w-5 h-5 text-red-600" />
                    ) : (
                      <Square className="w-5 h-5 text-ink/40" />
                    )}
                  </span>
                  <div>
                    <span className="block font-black text-sm text-ink mb-1">Mark as Leave / Holiday</span>
                    <span className="block text-xs text-ink/50 leading-relaxed">Checking this makes you fully unavailable for bookings on {formatFriendlyDate(selectedDate)}.</span>
                  </div>
                </button>

                {/* 2. Custom Hours Checkbox */}
                <button
                  type="button"
                  disabled={isSelectedOnLeave}
                  onClick={() => handleToggleCustomHours(!isSelectedOnCustomHours)}
                  className={`p-5 rounded-2xl border-2 text-left transition-all flex items-start gap-4 ${
                    isSelectedOnCustomHours
                      ? "border-blue-500 bg-blue-50/20"
                      : "border-ink/10 hover:border-blue-500/30 bg-white"
                  } ${isSelectedOnLeave ? "opacity-40 cursor-not-allowed" : ""}`}
                >
                  <span className="mt-0.5">
                    {isSelectedOnCustomHours ? (
                      <CheckSquare className="w-5 h-5 text-blue-600" />
                    ) : (
                      <Square className="w-5 h-5 text-ink/40" />
                    )}
                  </span>
                  <div>
                    <span className="block font-black text-sm text-ink mb-1">Use Custom Hours Today</span>
                    <span className="block text-xs text-ink/50 leading-relaxed">Override weekly schedule defaults to set custom available shifts for this specific day.</span>
                  </div>
                </button>
              </div>

              {/* Conditional Panel rendering depending on state */}
              <div className="h-[2px] bg-ink/5" />

              {isSelectedOnLeave ? (
                /* State 1: On Leave Banner */
                <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center text-red-800 space-y-2 flex flex-col items-center">
                  <ShieldAlert className="w-8 h-8 text-red-600" />
                  <span className="block font-black text-base">You are on Leave</span>
                  <span className="block text-xs text-red-700/80">Customers visiting your profile will see this date marked as unavailable/holiday, and cannot schedule bookings.</span>
                </div>
              ) : isSelectedOnCustomHours ? (
                /* State 2: Custom Hours Setup */
                <div className="space-y-6">
                  <div>
                    <span className="block font-black text-sm text-ink mb-2">Custom Shift Windows for Today</span>
                    <div className="flex flex-wrap gap-2 min-h-[50px] bg-cream-tint/20 p-4 border border-ink/5 rounded-2xl items-center">
                      {selectedDayOverride.customSlots?.length === 0 ? (
                        <p className="text-xs text-ink/40 italic pl-1 flex items-center gap-1.5">
                          <Info className="w-4 h-4 text-ink/30" />
                          No custom windows added. Add custom windows below to define shifts.
                        </p>
                      ) : (
                        selectedDayOverride.customSlots.map((w: TimeWindow, idx: number) => (
                          <span 
                            key={idx}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-ink/10 text-xs font-bold text-ink"
                          >
                            <Clock className="w-3.5 h-3.5 text-bhagva" />
                            {w.start} - {w.end}
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomWindow(idx)}
                              className="text-red-500 hover:text-red-700 font-bold ml-1 text-sm"
                            >
                              ×
                            </button>
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Add Custom time window */}
                  <div className="bg-cream/40 p-4 border border-ink/5 rounded-2xl space-y-3">
                    <span className="text-xs font-black text-ink/60 uppercase block">
                      Add Custom Availability Window
                    </span>
                    <div className="flex flex-col sm:flex-row items-end gap-3">
                      <div className="w-full">
                        <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">Start Time</label>
                        <input 
                          type="time" 
                          value={newCustomStart}
                          onChange={(e) => setNewCustomStart(e.target.value)}
                          className="w-full px-4 py-2 rounded-xl border border-ink/10 bg-white text-sm outline-none focus:border-bhagva" 
                        />
                      </div>
                      <div className="w-full">
                        <label className="block text-[10px] font-bold text-ink/60 uppercase mb-1">End Time</label>
                        <input 
                          type="time" 
                          value={newCustomEnd}
                          onChange={(e) => setNewCustomEnd(e.target.value)}
                          className="w-full px-4 py-2 rounded-xl border border-ink/10 bg-white text-sm outline-none focus:border-bhagva" 
                        />
                      </div>
                      <button 
                        type="button"
                        onClick={handleAddCustomWindow}
                        className="w-full sm:w-auto px-6 py-2 bg-bhagva text-white font-bold text-sm rounded-xl shadow-sm hover:bg-bhagva/90 flex items-center justify-center gap-1"
                      >
                        <Plus className="w-4 h-4" /> Add
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* State 3: Weekly default shift active */
                <div className="space-y-4 bg-green-50/20 border border-green-100 rounded-2xl p-5">
                  <div className="flex items-center gap-2 text-green-800">
                    <Info className="w-5 h-5 text-green-700" />
                    <span className="font-bold text-sm">Using Weekly Default Settings</span>
                  </div>
                  
                  {weeklyDayConfig.enabled ? (
                    <div className="space-y-2">
                      <p className="text-xs text-ink/60 leading-relaxed">
                        You are configured as available today based on your default <strong>{weekdayName}</strong> schedule.
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {weeklyDayConfig.windows.map((w: TimeWindow, idx: number) => (
                          <span 
                            key={idx}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-ink/5 text-xs font-bold text-ink"
                          >
                            <Clock className="w-3.5 h-3.5 text-bhagva" />
                            {w.start} - {w.end}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-ink/50 italic leading-relaxed">
                      You are set to unavailable today by default (weekday schedule is disabled).
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Save all actions footer */}
      <div className="pt-4 flex justify-end">
        <button 
          onClick={handleSaveAllAvailability} 
          disabled={saving} 
          className="w-full md:w-auto px-10 py-3.5 rounded-xl bg-night text-white font-bold text-sm shadow-md hover:bg-night/90 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving Changes..." : "Save All Availability"}
        </button>
      </div>
    </div>
  );
}
