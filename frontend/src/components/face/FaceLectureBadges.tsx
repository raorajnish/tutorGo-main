import { Badge } from "@/components/ui/Badge";
import type { Lecture } from "@/lib/types";

/** Small face-attendance markers for a lecture row. Renders nothing for
 * institutes without the module (the API omits the fields). */
export function FaceLectureBadges({ lecture }: { lecture: Pick<Lecture, "faceVerification" | "kioskMarked"> }) {
  const fv = lecture.faceVerification;
  const kiosk = lecture.kioskMarked ?? 0;
  if (!fv && !kiosk) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {fv && (
        <Badge
          tone={fv.result === "PASSED" ? "success" : "warning"}
          title={`${new Date(fv.at).toLocaleString("en-IN")}${fv.score != null && fv.score > 0 ? ` · match ${(fv.score * 100).toFixed(0)}%` : ""}`}
          className="whitespace-nowrap"
        >
          {fv.result === "PASSED" ? "Faculty face-verified" : "Faculty not face-verified"}
        </Badge>
      )}
      {kiosk > 0 && (
        <Badge tone="primary" className="whitespace-nowrap">
          {kiosk} scanned
        </Badge>
      )}
    </div>
  );
}
