"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Toggle } from "@/components/ui/Toggle";
import type { Room, CreateRoomPayload } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  roomToEdit: Room | null;
}

export function RoomModal({ open, onClose, onSaved, roomToEdit }: Props) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [capacity, setCapacity] = useState("");
  const [building, setBuilding] = useState("");
  const [isActive, setIsActive] = useState(true);

  // Geofencing
  const [geoEnabled, setGeoEnabled] = useState(false);
  const [geoLat, setGeoLat] = useState("");
  const [geoLng, setGeoLng] = useState("");
  const [geoRadiusM, setGeoRadiusM] = useState(200);
  const [locating, setLocating] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (roomToEdit) {
      setName(roomToEdit.name);
      setCode(roomToEdit.code ?? "");
      setCapacity(roomToEdit.capacity ? String(roomToEdit.capacity) : "");
      setBuilding(roomToEdit.building ?? "");
      setIsActive(roomToEdit.isActive);
      setGeoEnabled(!!roomToEdit.geoEnabled);
      setGeoLat(roomToEdit.geoLat != null ? String(roomToEdit.geoLat) : "");
      setGeoLng(roomToEdit.geoLng != null ? String(roomToEdit.geoLng) : "");
      setGeoRadiusM(roomToEdit.geoRadiusM ?? 200);
    } else {
      setName("");
      setCode("");
      setCapacity("");
      setBuilding("");
      setIsActive(true);
      setGeoEnabled(false);
      setGeoLat("");
      setGeoLng("");
      setGeoRadiusM(200);
    }
    setError(null);
  }, [open, roomToEdit]);

  const getCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoLat(pos.coords.latitude.toFixed(6));
        setGeoLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (err) => {
        setError(`Could not get location: ${err.message}`);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Room name is required.");
      return;
    }
    if (geoEnabled) {
      const latNum = parseFloat(geoLat);
      const lngNum = parseFloat(geoLng);
      if (isNaN(latNum) || isNaN(lngNum)) {
        setError("Please provide valid latitude and longitude when custom geofencing is enabled.");
        return;
      }
    }
    setError(null);
    setSubmitting(true);

    const payload: CreateRoomPayload = {
      name: name.trim(),
      code: code.trim() || undefined,
      capacity: capacity ? Number(capacity) : undefined,
      building: building.trim() || undefined,
      isActive,
      geoEnabled,
      geoLat: geoEnabled && geoLat ? parseFloat(geoLat) : null,
      geoLng: geoEnabled && geoLng ? parseFloat(geoLng) : null,
      geoRadiusM: geoEnabled ? geoRadiusM : 200,
    };

    try {
      if (roomToEdit) {
        await apiFetch(`/rooms/${roomToEdit.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await apiFetch("/rooms", { method: "POST", body: JSON.stringify(payload) });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not save room.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={roomToEdit ? `Edit ${roomToEdit.name}` : "Add classroom / room"}
      description="Define a physical room or lab to assign when scheduling lectures and tests."
      width="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="room-form" disabled={submitting}>
            {submitting ? "Saving…" : roomToEdit ? "Save changes" : "Create room"}
          </Button>
        </>
      }
    >
      <form id="room-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Room name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Room 101, Physics Lab A" />
          <Input label="Short code (optional)" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. R101, LAB-A" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Capacity (seats, optional)" type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="e.g. 45" />
          <Input label="Building / Floor (optional)" value={building} onChange={(e) => setBuilding(e.target.value)} placeholder="e.g. Main Block, 2nd Floor" />
        </div>

        {/* Room-specific Geofencing */}
        <div className="rounded-xl border border-border bg-secondary/20 p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-foreground">Specific Room Location (Geofencing)</p>
              <p className="text-xs text-muted-foreground">
                {geoEnabled
                  ? "Overrides institute-level geofences for lectures held in this room."
                  : "Same as institute — uses default institute campus zones."}
              </p>
            </div>
            <Toggle checked={geoEnabled} onChange={setGeoEnabled} label="Room Geofence" />
          </div>

          {geoEnabled && (
            <div className="space-y-3 pt-1 border-t border-border">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Coordinates</span>
                <Button variant="secondary" className="px-2.5 py-1 text-xs" type="button" onClick={getCurrentLocation} disabled={locating}>
                  {locating ? "Locating…" : "📍 Use My Location"}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Latitude"
                  type="number"
                  step="any"
                  value={geoLat}
                  onChange={(e) => setGeoLat(e.target.value)}
                  placeholder="e.g. 19.0760"
                  required
                />
                <Input
                  label="Longitude"
                  type="number"
                  step="any"
                  value={geoLng}
                  onChange={(e) => setGeoLng(e.target.value)}
                  placeholder="e.g. 72.8777"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">Radius (metres)</span>
                  <span className="text-xs font-semibold text-primary">{geoRadiusM} m</span>
                </div>
                <Input
                  type="number"
                  min={50}
                  max={5000}
                  step={10}
                  value={geoRadiusM}
                  onChange={(e) => setGeoRadiusM(Math.max(50, Math.min(5000, Number(e.target.value) || 200)))}
                  className="mt-1"
                />
              </div>
            </div>
          )}
        </div>

        {roomToEdit && (
          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-border text-accent focus:ring-accent"
            />
            <span className="text-sm font-medium text-foreground">Active (available for scheduling)</span>
          </label>
        )}

        {error && <div className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}
      </form>
    </Modal>
  );
}
