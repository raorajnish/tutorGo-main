import type { InstituteProfile, PublicReceipt } from "./types";

/** Everything a printed document's letterhead/footer needs about the issuing
 * institute — one shape so staff modals (built from /org) and the public
 * receipt page (built from the receipt payload) render identically. */
export interface InstituteBrand {
  name: string;
  logoDataUrl: string | null;
  addressLine: string | null;
  contactLine: string | null;
  registrationNo: string | null;
  footerNote: string | null;
}

type BrandSource = Pick<
  InstituteProfile,
  "address" | "city" | "state" | "phone" | "email" | "website" | "registrationNo" | "logoDataUrl" | "receiptFooterNote"
>;

function from(name: string, s: Partial<BrandSource> | null | undefined): InstituteBrand {
  const place = [s?.city, s?.state].filter(Boolean).join(", ");
  const addressLine = [s?.address, place].filter(Boolean).join(", ") || null;
  const contactLine =
    [s?.phone && `Ph: ${s.phone}`, s?.email, s?.website?.replace(/^https?:\/\//, "")].filter(Boolean).join("  |  ") || null;
  return {
    name,
    logoDataUrl: s?.logoDataUrl ?? null,
    addressLine,
    contactLine,
    registrationNo: s?.registrationNo ?? null,
    footerNote: s?.receiptFooterNote ?? null,
  };
}

export const brandFromProfile = (fallbackName: string, p: InstituteProfile | null) => from(p?.name ?? fallbackName, p);
export const brandFromPublic = (i: PublicReceipt["institute"]) => from(i.name, i);
