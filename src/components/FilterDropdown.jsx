import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getGamepadFocus, setGamepadFocus } from "../utils/gamepadSpatialNav";

// A dropdown drawn by the app instead of a native <select>. Native selects
// can't be opened from a gamepad (opening one from code needs a real tap or
// key press), and with a TV remote Left/Right change a closed select's value
// instead of moving on. This one is a plain button; OK/A/click opens a list
// of buttons in a full-screen overlay, which spatial navigation then keeps
// the highlight inside, and Back (or a click outside) closes.
export default function FilterDropdown({ label, value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  // Was the user steering with a remote/gamepad when the list opened?
  const steeredRef = useRef(false);
  const current = options.find((o) => o.value === value);

  const close = useCallback(() => {
    setOpen(false);
    const trigger = triggerRef.current;
    if (!trigger) return;
    if (steeredRef.current) setGamepadFocus(trigger, { scroll: false });
    else trigger.focus({ preventScroll: true });
  }, []);

  const choose = (option) => {
    if (option.disabled) return;
    if (option.value !== value) onChange(option.value);
    close();
  };

  const openList = () => {
    steeredRef.current = getGamepadFocus() === triggerRef.current;
    setOpen(true);
  };

  // Below the button, or above it when there's more room there
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      const margin = 8;
      const below = window.innerHeight - r.bottom - margin;
      const above = r.top - margin;
      const width = Math.min(Math.max(r.width, 200), window.innerWidth - margin * 2);
      const left = Math.min(Math.max(margin, r.left), window.innerWidth - width - margin);
      setPosition(below >= 220 || below >= above
        ? { left, width, top: r.bottom + 4, maxHeight: below - 4 }
        : { left, width, bottom: window.innerHeight - r.top + 4, maxHeight: above - 4 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  // Start on the current option
  useEffect(() => {
    if (!open || !position) return;
    const list = listRef.current;
    const selected = list?.querySelector('[aria-selected="true"]:not(:disabled)')
      || list?.querySelector("button:not(:disabled)");
    if (!selected) return;
    selected.scrollIntoView({ block: "nearest" });
    if (steeredRef.current) setGamepadFocus(selected);
    else selected.focus({ preventScroll: true });
  }, [open, position]);

  const onListKey = (e) => {
    if (e.key === "Escape" || e.key === "Backspace" || e.key === "GoBack") {
      // Close just this list, not the whole search box
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    // Keyboard without remote mode: move between the options here. (With a
    // remote, spatial navigation does it; it skips events handled here.)
    const buttons = [...listRef.current.querySelectorAll("button:not(:disabled)")];
    const i = buttons.indexOf(document.activeElement);
    const next = buttons[i + (e.key === "ArrowDown" ? 1 : -1)];
    e.preventDefault();
    e.stopPropagation();
    if (!next) return;
    if (steeredRef.current) setGamepadFocus(next);
    else next.focus();
  };

  return (
    <div className="search-filter">
      <span className="search-filter-label">{label}</span>
      <button
        ref={triggerRef}
        type="button"
        className="search-filter-input filter-dropdown"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current?.label ?? ""}`}
        onClick={() => (open ? close() : openList())}
      >
        <span className="filter-dropdown-value">{current?.label ?? ""}</span>
        <svg className="filter-dropdown-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && createPortal(
        <div className="filter-dropdown-overlay" onClick={close}>
          {position && (
            <div
              ref={listRef}
              className="filter-dropdown-list"
              role="listbox"
              aria-label={label}
              style={position}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={onListKey}
            >
              {options.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  disabled={o.disabled}
                  className={`filter-dropdown-option${o.value === value ? " filter-dropdown-option--selected" : ""}`}
                  onClick={() => choose(o)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
