"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ClockBar } from "@/components/admin/clock-bar";
import { trpc } from "@/lib/trpc";

const NAV = [
  { href: "/admin", label: "Pipeline" },
  { href: "/admin/attention", label: "Needs attention" },
  { href: "/admin/outbox", label: "Outbox" },
  { href: "/admin/config", label: "Config" },
  { href: "/admin/simulate", label: "Simulate" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === "/admin/login";
  const me = trpc.admin.me.useQuery();
  const logout = trpc.admin.logout.useMutation({ onSuccess: () => router.replace("/admin/login") });
  const loggedOut = me.data?.isAdmin === false;

  // The server rejects every admin call without the cookie. This only sends the browser to the form.
  useEffect(() => {
    if (loggedOut && !isLoginPage) router.replace("/admin/login");
  }, [loggedOut, isLoginPage, router]);

  if (isLoginPage) return <>{children}</>;
  if (!me.data?.isAdmin) return <p className="p-8 text-sm text-muted-foreground">Checking login...</p>;

  return (
    <div>
      <nav className="flex items-center gap-5 border-b px-6 py-3 text-sm">
        <strong>Alcovia onboarding</strong>
        {NAV.map((item) => (
          <Link key={item.href} href={item.href} className={pathname === item.href ? "font-semibold underline" : ""}>
            {item.label}
          </Link>
        ))}
        <button className="ml-auto text-muted-foreground" onClick={() => logout.mutate()}>
          Log out
        </button>
      </nav>
      <ClockBar />
      <main className="p-6">{children}</main>
    </div>
  );
}
