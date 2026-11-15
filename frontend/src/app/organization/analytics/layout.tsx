import { ProtectedShell } from "@/components/app-shell/ProtectedShell";
import { RoleRoute } from "@/components/app-shell/RoleRoute";

export default function OrganizationAnalyticsLayout({ children }: { children: React.ReactNode }) {
  return <ProtectedShell><RoleRoute allow={["OWNER"]}>{children}</RoleRoute></ProtectedShell>;
}
