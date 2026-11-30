import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PlayIcon } from "./Icons";

const label = (season, episode, name) =>
  `S${season}E${episode}${name ? ` · ${name}` : ""}`;

// Shown when a New Episodes card is opened but the user hasn't watched the
// episodes before it: pick up where they left off, or play the newest one.
export default function CatchUpPrompt({ resume, latest, onResume, onLatest, onClose }) {
  const { t } = useTranslation();
  const resumeRef = useRef(null);

  useEffect(() => {
    resumeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const resumeLabel = label(resume.season, resume.episode, resume.name);
  const latestLabel = label(latest.season, latest.episode, latest.name);

  return (
    <div className="close-confirm-overlay" onClick={onClose}>
      <div
        className="close-confirm-modal catch-up-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="catch-up-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="close-confirm-icon-wrap">
          <div className="close-confirm-icon-ring">
            <PlayIcon />
          </div>
        </div>
        <div className="close-confirm-title" id="catch-up-title">
          {t(resume.reason === "start" ? "tv.catchUp.titleStart" : "tv.catchUp.title")}
        </div>
        <div className="close-confirm-body">
          {t(resume.reason === "start" ? "tv.catchUp.bodyStart" : "tv.catchUp.body", {
            latest: `S${latest.season}E${latest.episode}`,
          })}
        </div>
        <div className="close-confirm-actions">
          <button ref={resumeRef} className="btn close-confirm-btn-confirm" onClick={onResume}>
            {t(`tv.catchUp.${resume.reason}`, { episode: resumeLabel })}
          </button>
          <button className="btn close-confirm-btn-cancel" onClick={onLatest}>
            {t("tv.catchUp.playLatest", { episode: latestLabel })}
          </button>
        </div>
      </div>
    </div>
  );
}
