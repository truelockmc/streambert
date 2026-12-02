import { hasCapability, isWebBuild } from "../utils/capabilities";
import { lazy, Suspense } from "react";
import { currentProfile, isKidsProfile } from "../utils/profile";
import { signOut } from "../web/profiles/profilesApi";
import { useSeasonalEvent } from "../components/seasonalEvents.jsx";
import {
  StreambertLogo,
  HomeIcon,
  SearchIcon,
  HistoryIcon,
  SettingsIcon,
  DownloadsQueueIcon,
  QuitIcon,
  BackIcon,
  HelpIcon,
} from "./Icons";

const ProfileMenu = import.meta.env.MODE === "web" ? lazy(() => import("../web/profiles/ProfileMenu")) : null;

export default function Sidebar({
  page,
  onNavigate,
  onSearch,
  activeDownloads,
  canGoBack,
  onBack,
  onShowShortcuts,
}) {
  const seasonalEvent = useSeasonalEvent();

  return (
    <div className="sidebar">
      <div
        className="sidebar-logo"
        onClick={() => onNavigate("home")}
        title="Streambert"
        style={{ position: "relative" }}
      >
        <StreambertLogo />
        {seasonalEvent && seasonalEvent.render()}
      </div>

      {canGoBack && (
        <SideBtn
          onClick={onBack}
          icon={<BackIcon />}
          label="Back (Ctrl+Z)"
          navBack
        />
      )}

      <SideBtn onClick={onSearch} icon={<SearchIcon />} label="Search  (⌘F)" />
      <SideBtn
        active={page === "home"}
        onClick={() => onNavigate("home")}
        icon={<HomeIcon />}
        label="Home"
      />
      <SideBtn
        active={page === "history"}
        onClick={() => onNavigate("history")}
        icon={<HistoryIcon />}
        label="Library & History"
      />
      {!isKidsProfile() && <SideBtn
        active={page === "downloads"}
        onClick={() => onNavigate("downloads")}
        icon={<DownloadsQueueIcon />}
        label="Downloads"
        badge={activeDownloads > 0 ? activeDownloads : null}
      />}

      <div className="sidebar-bottom">
        <SideBtn
          onClick={onShowShortcuts}
          icon={<HelpIcon />}
          label="Help & Shortcuts (?)"
        />
        {ProfileMenu && currentProfile() && <Suspense fallback={null}><ProfileMenu profile={currentProfile()} /></Suspense>}
        <SideBtn
          active={page === "settings"}
          onClick={() => onNavigate("settings")}
          icon={<SettingsIcon />}
          label="Settings"
        />
        {hasCapability("windowControls") && <button
          className="sidebar-btn"
          onClick={() => window.electron?.quitApp?.()}
          title="Quit App"
          style={{ color: "#e53e3e", marginTop: 4 }}
        >
          <QuitIcon />
          <span className="tooltip">Quit App</span>
        </button>}
        {isWebBuild() && <button className="sidebar-btn" title="Log out" aria-label="Log out"
          onClick={() => { void signOut().catch(console.error); }}><QuitIcon /><span className="tooltip">Log out</span></button>}
      </div>
    </div>
  );
}

function SideBtn({ active, onClick, icon, label, badge, navBack }) {
  return (
    <button
      className={`sidebar-btn ${active ? "active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      data-nav-back={navBack ? "" : undefined}
      style={{ position: "relative" }}
    >
      {icon}
      <span className="tooltip">{label}</span>
      {badge && (
        <span
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            minWidth: 16,
            height: 16,
            borderRadius: 8,
            background: "var(--red)",
            color: "white",
            fontSize: 10,
            fontWeight: 700,
            lineHeight: "16px",
            textAlign: "center",
            padding: "0 4px",
          }}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
