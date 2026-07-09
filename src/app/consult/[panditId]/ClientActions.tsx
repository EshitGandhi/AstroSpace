"use client";

import { useState, useEffect } from "react";
import { MessageCircle, Phone, Video, Calendar, Wallet, Loader2, X, AlertTriangle, Check } from "lucide-react";
import { useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";

type ConsultMode = "CHAT" | "VOICE" | "VIDEO";

export default function ClientActions({ pandit }: { pandit: any }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedMode, setSelectedMode] = useState<ConsultMode | null>(null);
  const [isInstant, setIsInstant] = useState(true);
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [walletBalance, setWalletBalance] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [packages, setPackages] = useState<any[]>([]);
  const [selectedPackage, setSelectedPackage] = useState<any | null>(null);
  const [loadingPackages, setLoadingPackages] = useState(false);

  // Slots and availability states
  const [slotsData, setSlotsData] = useState<any[]>([]);
  const [nextAvailable, setNextAvailable] = useState<any>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlotStart, setSelectedSlotStart] = useState<string | null>(null);

  const { data: session } = useSession();

  const getSlotDuration = () => {
    return selectedPackage ? selectedPackage.duration : 30; // default to 30 mins
  };

  const fetchSlots = async () => {
    if (isInstant || !selectedMode) return;
    setLoadingSlots(true);
    try {
      const dur = getSlotDuration();
      const res = await fetch(`/api/pandit/${pandit.id}/slots?duration=${dur}`);
      if (res.ok) {
        const data = await res.json();
        setSlotsData(data.availability || []);
        setNextAvailable(data.nextAvailableSlot || null);
        
        // Auto-select first available date with slots
        const availableDay = data.availability.find((d: any) => d.status === "AVAILABLE" && d.slots.length > 0);
        if (availableDay) {
          setScheduledDate(availableDay.date);
        }
      }
    } catch {
      toast.error("Failed to load available slots.");
    } finally {
      setLoadingSlots(false);
    }
  };

  useEffect(() => {
    if (modalOpen && !isInstant && selectedMode) {
      fetchSlots();
      setSelectedSlotStart(null);
    }
  }, [modalOpen, isInstant, selectedMode, selectedPackage]);

  // Helper date formatters
  const getDayLabel = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "short" });
  };

  const getDateLabel = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("en-US", { day: "2-digit" });
  };

  const getFullDateLabel = (dateStr: string) => {
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  };

  const formatTimeLabel = (isoStr: string) => {
    const d = new Date(isoStr);
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
  };

  const formatNextAvailableLabel = (slot: { start: string }) => {
    const d = new Date(slot.start);
    const dayStr = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    const timeStr = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
    return `${dayStr} at ${timeStr}`;
  };
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.get("schedule") === "true") {
      setIsInstant(false);
      setModalOpen(true);
    }
  }, [searchParams]);

  const fetchBalance = async () => {
    if (!session?.user) return;
    setLoadingBalance(true);
    try {
      const res = await fetch("/api/wallet/balance");
      if (res.ok) {
        const data = await res.json();
        setWalletBalance(data.balanceRupees || 0);
      }
    } catch {
      // silent
    } finally {
      setLoadingBalance(false);
    }
  };

  const fetchPackages = async () => {
    setLoadingPackages(true);
    try {
      const res = await fetch(`/api/guru/${pandit.id}/packages`);
      if (res.ok) {
        const data = await res.json();
        setPackages(data);
      }
    } catch {
      // silent
    } finally {
      setLoadingPackages(false);
    }
  };

  useEffect(() => {
    if (modalOpen) {
      fetchBalance();
      fetchPackages();
    }
  }, [modalOpen, session]);

  // Reset selected package when mode changes
  useEffect(() => {
    setSelectedPackage(null);
  }, [selectedMode]);

  const handleOpenModal = (mode: ConsultMode, instant: boolean) => {
    if (!session?.user) {
      router.push("/sign-in?callbackUrl=/consult/" + pandit.id);
      return;
    }
    if (instant && !pandit.isOnline) {
      toast.error("Pandit is currently unavailable for instant consultation.");
      return;
    }
    setSelectedMode(mode);
    setIsInstant(instant);
    setModalOpen(true);
  };

  const getPricePerMinute = (mode: ConsultMode): number => {
    switch (mode) {
      case "CHAT": return pandit.chatPrice || 15;
      case "VOICE": return pandit.callPrice || 25;
      case "VIDEO": return pandit.videoCallPrice || 35;
    }
  };

  const getMinimumBalance = (mode: ConsultMode): number => {
    if (selectedPackage) return selectedPackage.packagePrice;
    return Math.max(50, getPricePerMinute(mode) * 5); // Require at least 5 mins or ₹50 for pay-per-minute
  };

  const hasSufficientBalance = (mode: ConsultMode | null): boolean => {
    if (!mode) return false;
    const required = selectedPackage ? selectedPackage.packagePrice : getMinimumBalance(mode);
    return walletBalance >= required;
  };

  const handleSubmit = async () => {
    if (!selectedMode) return;

    const requiredBalance = getMinimumBalance(selectedMode);
    if (walletBalance < requiredBalance) {
      toast.error(`Minimum ₹${requiredBalance} balance required. Please recharge.`);
      return;
    }

    if (!isInstant && !selectedSlotStart) {
      toast.error("Please select an available time slot.");
      return;
    }

    setSubmitting(true);
    try {
      const perMinute = getPricePerMinute(selectedMode);

      const body: any = {
        panditId: pandit.id,
        mode: selectedMode,
        isInstant,
        perMinutePrice: perMinute,
      };

      if (selectedPackage) {
        const original = perMinute * selectedPackage.duration;
        const discountPercentage = original > 0 
          ? Math.round(((original - selectedPackage.packagePrice) / original) * 100)
          : 0;

        body.packageId = selectedPackage.id;
        body.duration = selectedPackage.duration;
        body.originalPrice = original;
        body.discountedPrice = selectedPackage.packagePrice;
        body.discountPercentage = discountPercentage;
      }

      if (!isInstant && selectedSlotStart) {
        body.scheduledTime = selectedSlotStart;
        body.duration = getSlotDuration();
      }

      const res = await fetch("/api/consultation/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        toast.success(isInstant ? "Request sent! Waiting for pandit to accept..." : "Consultation scheduled successfully!");
        setModalOpen(false);
        router.push(`/dashboard/consultations`);
      } else {
        const data = await res.json();
        toast.error(data.error || "Failed to create request");
      }
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const modeOptions = [
    { mode: "CHAT" as ConsultMode, icon: MessageCircle, label: "Chat", price: pandit.chatPrice || 15, enabled: pandit.supportsChat },
    { mode: "VOICE" as ConsultMode, icon: Phone, label: "Voice", price: pandit.callPrice || 25, enabled: pandit.supportsVoice },
    { mode: "VIDEO" as ConsultMode, icon: Video, label: "Video", price: pandit.videoCallPrice || 35, enabled: pandit.supportsVideo },
  ];

  return (
    <>
      {/* Action Buttons Card */}
      <div className="bg-white rounded-3xl p-6 border border-ink/5 shadow-sm space-y-4">
        <div>
          <h3 className="font-bold font-heading text-lg text-ink">Consult Now</h3>
          <p className="text-xs text-ink/50 mt-1">Initiate a live consultation or book a future session.</p>
        </div>
        <div className="flex flex-col gap-3">
          <button
            onClick={() => handleOpenModal("CHAT", true)}
            disabled={!pandit.isOnline}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-bhagva text-white font-bold shadow-sm hover:bg-bhagva/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            <MessageCircle className="w-4 h-4" /> Chat Now
          </button>
          {pandit.supportsVoice && (
            <button
              onClick={() => handleOpenModal("VOICE", true)}
              disabled={!pandit.isOnline}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-green-600 text-white font-bold shadow-sm hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
            >
              <Phone className="w-4 h-4" /> Voice Call
            </button>
          )}
          {pandit.supportsVideo && (
            <button
              onClick={() => handleOpenModal("VIDEO", true)}
              disabled={!pandit.isOnline}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-purple-600 text-white font-bold shadow-sm hover:bg-purple-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-sm"
            >
              <Video className="w-4 h-4" /> Video Call
            </button>
          )}
          <button
            onClick={() => {
              if (!session?.user) {
                router.push("/sign-in?callbackUrl=/consult/" + pandit.id);
                return;
              }
              setIsInstant(false);
              setModalOpen(true);
            }}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-white border-2 border-bhagva text-bhagva font-bold hover:bg-bhagva/5 transition-colors text-sm"
          >
            <Calendar className="w-4 h-4" /> Schedule Consultation
          </button>
        </div>
      </div>

      {/* Consultation Request Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-ink/5">
              <h2 className="text-xl font-bold font-heading text-ink">
                {isInstant ? "Start Consultation" : "Schedule Consultation"}
              </h2>
              <button onClick={() => setModalOpen(false)} className="p-2 hover:bg-ink/5 rounded-xl transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Mode Selection */}
              <div>
                <label className="text-sm font-bold text-ink mb-3 block">Select Mode</label>
                <div className="grid grid-cols-3 gap-3">
                  {modeOptions.filter(m => m.enabled).map(({ mode, icon: Icon, label, price }) => (
                    <button
                      key={mode}
                      onClick={() => setSelectedMode(mode)}
                      className={`p-4 rounded-2xl border-2 transition-all flex flex-col items-center gap-2 ${
                        selectedMode === mode
                          ? "border-bhagva bg-bhagva/5 shadow-sm"
                          : "border-ink/10 hover:border-bhagva/30"
                      }`}
                    >
                      <Icon className={`w-6 h-6 ${selectedMode === mode ? "text-bhagva" : "text-ink/50"}`} />
                      <span className="font-bold text-sm">{label}</span>
                      <span className="text-xs text-ink/60">₹{price}/min</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Schedule Available Slots Picker */}
              {!isInstant && selectedMode && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-bold text-ink block">Select Date & Time</label>
                    {loadingSlots && <Loader2 className="w-4 h-4 animate-spin text-bhagva" />}
                  </div>

                  {/* Horizontal 7-Day Calendar */}
                  <div className="flex gap-2 overflow-x-auto pb-2 -mx-2 px-2 hide-scrollbar">
                    {slotsData.map((day: any) => {
                      const isSelected = scheduledDate === day.date;
                      const hasSlots = day.slots && day.slots.length > 0;
                      
                      let statusColor = "bg-red-500";
                      let statusText = "Full";
                      if (day.status === "AVAILABLE" && hasSlots) {
                        statusColor = "bg-green-500";
                        statusText = "Available";
                      } else if (day.status === "UNAVAILABLE") {
                        statusColor = "bg-gray-400";
                        statusText = "Off";
                      } else if (day.status === "HOLIDAY") {
                        statusColor = "bg-purple-500";
                        statusText = "Holiday";
                      }

                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() => {
                            setScheduledDate(day.date);
                            setSelectedSlotStart(null);
                          }}
                          className={`flex-shrink-0 w-16 p-3 rounded-2xl border-2 text-center transition-all flex flex-col items-center gap-1 ${
                            isSelected
                              ? "border-bhagva bg-bhagva/5 shadow-sm font-bold"
                              : "border-ink/10 hover:border-bhagva/30 bg-white"
                          }`}
                        >
                          <span className={`text-[10px] uppercase font-black ${isSelected ? "text-bhagva" : "text-ink/40"}`}>
                            {getDayLabel(day.date)}
                          </span>
                          <span className="text-lg font-black text-ink leading-none">
                            {getDateLabel(day.date)}
                          </span>
                          <span className="flex items-center gap-1 mt-1">
                            <span className={`w-1.5 h-1.5 rounded-full ${statusColor}`} />
                            <span className="text-[8px] font-bold text-ink/50 uppercase">{statusText}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Time Slots Grid or Recommendation */}
                  <div className="min-h-[120px] bg-cream/30 border border-ink/5 rounded-2xl p-4 flex flex-col justify-center">
                    {(() => {
                      const selectedDayData = slotsData.find(d => d.date === scheduledDate);
                      
                      if (!selectedDayData) {
                        return (
                          <p className="text-center text-sm text-ink/50 italic py-4">
                            Select a date from the calendar to view slots.
                          </p>
                        );
                      }

                      const hasSlots = selectedDayData.slots && selectedDayData.slots.length > 0;

                      if (hasSlots) {
                        return (
                          <div className="space-y-3">
                            <span className="text-xs font-bold text-ink/60 uppercase block">
                              Slots for {getFullDateLabel(scheduledDate)}
                            </span>
                            <div className="grid grid-cols-3 gap-2">
                              {selectedDayData.slots.map((slot: any) => {
                                const isSelected = selectedSlotStart === slot.start;
                                return (
                                  <button
                                    key={slot.start}
                                    type="button"
                                    onClick={() => setSelectedSlotStart(slot.start)}
                                    className={`py-2 px-3 rounded-xl border text-center font-bold text-xs transition-all ${
                                      isSelected
                                        ? "bg-bhagva text-white border-bhagva shadow-sm scale-[1.02]"
                                        : "bg-white border-ink/10 text-ink/80 hover:border-bhagva/30"
                                    }`}
                                  >
                                    {formatTimeLabel(slot.start)}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      // Recommendations if today is empty
                      return (
                        <div className="text-center py-4 space-y-3">
                          <p className="text-sm font-semibold text-ink/75">
                            {selectedDayData.status === "HOLIDAY" 
                              ? "Pandit Ji is on Holiday on this day."
                              : selectedDayData.status === "UNAVAILABLE"
                              ? "Pandit Ji is unavailable on this day."
                              : "All slots are fully booked for this day."}
                          </p>
                          {nextAvailable ? (
                            <div className="bg-orange-50 border border-bhagva/20 rounded-xl p-3 inline-block">
                              <p className="text-xs text-ink/60 font-medium">Next available slot:</p>
                              <p className="text-sm font-black text-bhagva mt-0.5">
                                {formatNextAvailableLabel(nextAvailable)}
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  const d = new Date(nextAvailable.start);
                                  const localDateStr = d.getFullYear() + "-" + 
                                    String(d.getMonth() + 1).padStart(2, '0') + "-" + 
                                    String(d.getDate()).padStart(2, '0');
                                  
                                  setScheduledDate(localDateStr);
                                  setSelectedSlotStart(nextAvailable.start);
                                }}
                                className="mt-2 text-xs font-black text-bhagva hover:underline block mx-auto"
                              >
                                Jump to Next Available Slot
                              </button>
                            </div>
                          ) : (
                            <p className="text-xs text-ink/40 italic">
                              No slots available in the next 30 days.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Package Selection */}
              {selectedMode && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <label className="text-sm font-bold text-ink block">Choose Your Consultation Package</label>
                    <span className="text-xs font-semibold text-ink/50 bg-ink/5 px-2 py-1 rounded-md">Optional</span>
                  </div>
                  {loadingPackages ? (
                    <div className="flex items-center justify-center py-6">
                      <Loader2 className="w-6 h-6 animate-spin text-bhagva" />
                    </div>
                  ) : (() => {
                    const filteredPkgs = packages.filter(p => p.type === selectedMode);
                    if (filteredPkgs.length === 0) {
                      return (
                        <p className="text-sm text-ink/50 italic py-2">
                          No packages configured for this mode yet.
                        </p>
                      );
                    }

                    // Sort packages by duration
                    const sorted = [...filteredPkgs].sort((a, b) => a.duration - b.duration);

                    // Precalculate original prices and discounts
                    const packagesWithDiscounts = sorted.map(pkg => {
                      const perMinutePrice = getPricePerMinute(pkg.type);
                      const originalPrice = perMinutePrice * pkg.duration;
                      const discountPercentage = originalPrice > 0 
                        ? Math.round(((originalPrice - pkg.packagePrice) / originalPrice) * 100)
                        : 0;
                      return { ...pkg, originalPrice, discountPercentage };
                    });

                    // Find package ID with highest discount
                    let highestDiscountId = "";
                    let maxDiscount = -1;
                    packagesWithDiscounts.forEach(p => {
                      if (p.discountPercentage > maxDiscount) {
                        maxDiscount = p.discountPercentage;
                        highestDiscountId = p.id;
                      }
                    });

                    const getBadgeText = (pkg: any, index: number, total: number) => {
                      if (total < 2) return null;
                      if (total === 2) {
                        return index === 0 ? "Most Popular" : "Best Value";
                      }
                      if (pkg.id === highestDiscountId && pkg.discountPercentage > 0) return "Best Value";
                      if (index === total - 1) return "Premium";
                      if (index === Math.floor(total / 2)) return "Most Popular";
                      return null;
                    };

                    return (
                      <div className="space-y-3">
                        {packagesWithDiscounts.map((pkg, idx) => {
                          const isSelected = selectedPackage?.id === pkg.id;
                          const badge = getBadgeText(pkg, idx, packagesWithDiscounts.length);
                          
                          return (
                            <button
                              key={pkg.id}
                              type="button"
                              onClick={() => setSelectedPackage(isSelected ? null : pkg)}
                              className={`w-full text-left p-4 rounded-2xl border-2 transition-all relative overflow-hidden flex items-center justify-between ${
                                isSelected
                                  ? "border-bhagva bg-orange-50/50 shadow-sm"
                                  : "border-ink/10 hover:border-bhagva/30 bg-white"
                              }`}
                            >
                              {/* Badge */}
                              {badge && (
                                <span className="absolute top-0 right-0 bg-bhagva text-white text-[10px] font-black px-2 py-0.5 rounded-bl-lg uppercase tracking-wider">
                                  {badge}
                                </span>
                              )}

                              <div className="flex-1">
                                <span className="block text-sm font-black text-ink mb-1">
                                  {pkg.duration} Minutes
                                </span>
                                <div className="flex items-baseline gap-2">
                                  <span className="text-lg font-black text-bhagva">
                                    ₹{pkg.packagePrice}
                                  </span>
                                  {pkg.discountPercentage > 0 && (
                                    <>
                                      <span className="text-xs text-ink/40 line-through">
                                        ₹{pkg.originalPrice}
                                      </span>
                                      <span className="text-xs font-bold text-green-600">
                                        Save {pkg.discountPercentage}%
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-center">
                                {isSelected ? (
                                  <div className="w-6 h-6 rounded-full bg-bhagva flex items-center justify-center text-white">
                                    <Check className="w-4 h-4" />
                                  </div>
                                ) : (
                                  <div className="w-6 h-6 rounded-full border border-ink/10" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Wallet Info */}
              <div className="bg-cream rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-5 h-5 text-bhagva" />
                    <span className="font-bold text-sm text-ink">Wallet Balance</span>
                  </div>
                  <span className={`font-bold text-lg ${!selectedMode || hasSufficientBalance(selectedMode) ? "text-green-600" : "text-red-600"}`}>
                    {loadingBalance ? <Loader2 className="w-4 h-4 animate-spin" /> : `₹${walletBalance.toFixed(2)}`}
                  </span>
                </div>
                {selectedMode && !hasSufficientBalance(selectedMode) && (
                  <div className="mt-3 flex items-center gap-2 text-red-600 text-sm">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                    <span>Minimum ₹{getMinimumBalance(selectedMode)} required. <a href="/wallet" className="underline font-bold">Recharge now</a></span>
                  </div>
                )}
                {selectedMode && selectedPackage && hasSufficientBalance(selectedMode) && (
                  <p className="mt-2 text-xs text-ink/50">
                    Includes {selectedPackage.duration} mins of {selectedMode.toLowerCase()} consultation.
                  </p>
                )}
                {selectedMode && !selectedPackage && (
                  <p className="mt-2 text-xs text-ink/60 font-medium">
                    Pay-per-minute mode: You will be charged ₹{getPricePerMinute(selectedMode)}/min.
                  </p>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="p-6 border-t border-ink/5">
              <button
                onClick={handleSubmit}
                disabled={!selectedMode || submitting || !hasSufficientBalance(selectedMode)}
                className="w-full py-4 bg-bhagva text-white rounded-2xl font-bold text-base hover:bg-bhagva/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <><Loader2 className="w-5 h-5 animate-spin" /> Sending Request...</>
                ) : isInstant ? (
                  "Send Request"
                ) : (
                  "Schedule Consultation"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
