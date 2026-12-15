"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { ClockBar } from "@/components/admin/clock-bar";
import { trpc } from "@/lib/trpc";

const NAV = [
  { href: "/admin", label: "Pipeline" },
  { href: "/admin/attention", label: "Needs attention" },
  { href: "/admin/cros", label: "CROs" },
  { href: "/admin/outbox", label: "Outbox" },
  { href: "/admin/metrics", label: "Metrics" },
  { href: "/admin/templates", label: "Templates" },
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
  // How many things are waiting for a human, shown next to "Needs attention".
  const attention = trpc.admin.attention.useQuery(undefined, {
    enabled: me.data?.isAdmin === true,
    refetchInterval: 10000,
  });
  const waiting = attention.data
    ? attention.data.failedSends.length +
      attention.data.invalidContacts.length +
      attention.data.openTasks.length +
      attention.data.stuck.length
    : 0;
  // "/admin" is active only on the pipeline itself. Other items also match their sub-pages.
  const isActive = (href: string) => (href === "/admin" ? pathname === href : pathname.startsWith(href));

  // The server rejects every admin call without the cookie. This only sends the browser to the form.
  useEffect(() => {
    if (loggedOut && !isLoginPage) router.replace("/admin/login");
  }, [loggedOut, isLoginPage, router]);

  if (isLoginPage) return <>{children}</>;
  if (!me.data?.isAdmin) return <p className="p-8 text-sm text-muted-foreground">Checking login...</p>;

  return (
    <div>
      <nav className="flex items-center gap-2 border-b px-6 py-3 text-sm">
        <strong className="mr-3">Alcovia onboarding</strong>
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-md px-2 py-1 ${isActive(item.href) ? "bg-muted font-semibold" : "text-muted-foreground hover:text-foreground"}`}
          >
            {item.label}
            {item.href === "/admin/attention" && waiting > 0 && (
              <span className="ml-1.5 rounded-full bg-destructive px-1.5 py-0.5 text-xs text-white">{waiting}</span>
            )}
          </Link>
        ))}
        <button className="ml-auto text-muted-foreground" onClick={() => logout.mutate()}>
          Log out
        </button>
      </nav>
      <ClockBar />
      <main className="mx-auto max-w-7xl p-6">{children}</main>
    </div>
  );
}
