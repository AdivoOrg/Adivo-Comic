"use client";

import { useEffect, useRef, useState } from "react";
import { Flag, X } from "lucide-react";
import { apiPost, ApiError } from "@/lib/apiClient";
import type { ReportReason, ReportResult, ReportTarget } from "@/lib/types";

const REASONS: { value: ReportReason; label: string; hint: string }[] = [
  { value: "spoiler", label: "Spoiler not marked", hint: "Reveals plot details without the spoiler flag." },
  { value: "spam", label: "Spam or advertising", hint: "Repeated, off-topic or promotional content." },
  { value: "harassment", label: "Harassment or abuse", hint: "Targets a reader or a creator." },
  { value: "other", label: "Something else", hint: "Add a short note so a moderator can judge it." }
];

const DETAIL_MAX = 300;

interface ReportDialogProps {
  targetType: ReportTarget;
  targetId: string;
  parentId?: string;
  contextLabel: string;
  onClose: () => void;
  onReported: (result: ReportResult) => void;
}

export function ReportDialog({
  targetType,
  targetId,
  parentId,
  contextLabel,
  onClose,
  onReported
}: ReportDialogProps) {
  const [reason, setReason] = useState<ReportReason>("spoiler");
  const [detail, setDetail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const payload = await apiPost<{ data: ReportResult }>("/api/reports", {
        target_type: targetType,
        target_id: targetId,
        parent_id: parentId,
        reason,
        detail: detail.trim()
      });
      onReported(payload.data);
      onClose();
    } catch (cause) {
      const failure = cause as ApiError;
      setError(
        failure.code === "invalid_target"
          ? "This was already reported or is no longer visible."
          : failure.message
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      className="sheet-scrim"
      onPointerDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Report ${targetType}`}
        ref={panelRef}
        tabIndex={-1}
      >
        <div className="sheet-head">
          <h2 className="sheet-title">
            <Flag size={16} />
            Report {targetType === "reply" ? "reply" : "post"}
          </h2>
          <button type="button" className="icon-btn icon-btn-plain" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <form className="sheet-body" id="report-form" onSubmit={submit}>
          <p className="report-context">{contextLabel}</p>
          <fieldset className="report-reasons">
            <legend className="sheet-label">Reason</legend>
            {REASONS.map((option) => (
              <label className="report-reason" key={option.value}>
                <input
                  type="radio"
                  name="report-reason"
                  value={option.value}
                  checked={reason === option.value}
                  onChange={() => setReason(option.value)}
                />
                <span className="report-reason-text">
                  <span className="report-reason-label">{option.label}</span>
                  <span className="report-reason-hint">{option.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div>
            <label className="label" htmlFor="report-detail">
              Note (optional)
            </label>
            <textarea
              id="report-detail"
              className="input input-area"
              rows={3}
              maxLength={DETAIL_MAX}
              value={detail}
              placeholder="What should a moderator know?"
              onChange={(event) => setDetail(event.target.value)}
            />
            <span className="field-hint">
              {detail.length}/{DETAIL_MAX}
            </span>
          </div>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
        <div className="sheet-foot">
          <button className="btn btn-ghost btn-sm" type="button" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button className="btn btn-primary btn-sm" type="submit" form="report-form" disabled={pending}>
            {pending ? "Sending…" : "Send report"}
          </button>
        </div>
      </div>
    </div>
  );
}
