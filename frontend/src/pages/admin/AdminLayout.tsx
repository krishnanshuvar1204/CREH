import { Link, NavLink, Outlet } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { isAdmin as hasAdminRole, useAuthStore } from "../../stores/authStore";

const tabs = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/listings", label: "Listings" },
  { to: "/admin/reports", label: "Reports" },
  { to: "/admin/disputes", label: "Disputes" },
];

// Shell for every /admin page: role gate + tab bar. The API enforces the role again on every call.
export default function AdminLayout() {
  const user = useAuthStore((st) => st.user);
  if (!hasAdminRole(user)) {
    return (
      <div className="mx-auto my-auto max-w-md px-6 py-24 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-red-100 text-red-700">
          <ShieldAlert className="size-7" />
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-ink">Admins only</h1>
        <p className="mt-2 text-slate-600">This area is reserved for CREH administrators.</p>
        <Link to="/" className="mt-8 inline-block rounded-full bg-ink px-7 py-3.5 font-bold text-white transition hover:-translate-y-0.5">
          Back to home
        </Link>
      </div>
    );
  }
  return (
    <div className="w-full flex-1 bg-cream text-ink">
      <div className="mx-auto w-full max-w-5xl px-5 pt-8 sm:px-8">
        <nav role="tablist" className="flex gap-2 overflow-x-auto border-b border-ink/10 [scrollbar-width:none]">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                `whitespace-nowrap border-b-2 px-4 py-3 text-sm font-bold transition ${
                  isActive ? "border-emerald-600 text-emerald-800" : "border-transparent text-slate-500 hover:text-ink"
                }`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </div>
  );
}
