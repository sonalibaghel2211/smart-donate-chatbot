import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigation } from "react-router";
import {
  CHATBOT_GUIDES,
  type ChatbotGuide,
  type ChatbotGuideKey,
} from "../utils/chatbot-guides";

interface ChatbotGuideTourProps {
  guideKey: ChatbotGuideKey;
  /** True when the merchant has typed on the current page since opening it. */
  mayHaveUnsavedChanges: boolean;
  onClose: () => void;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const FORM_WAIT_MS = 2_000;
const NAVIGATION_WAIT_MS = 15_000;
const SCROLL_CHECK_MS = 250;
const HIGHLIGHT_PADDING = 8;
const GAP = 12;
const FIELD_SELECTOR = "s-text-field, s-text-area, input, textarea";

function findTarget(target: string) {
  return document.querySelector<HTMLElement>(`[data-guide="${target}"]`);
}

/** True when the URL is the guide's page, including a required tab. */
function isGuidePage(href: string, pathname: string, search: string) {
  const target = new URL(href, "https://app.invalid");
  const current = new URLSearchParams(search);
  return (
    pathname.replace(/\/$/, "") === target.pathname &&
    [...target.searchParams].every(([key, value]) => current.get(key) === value)
  );
}

/** Gives every step the page it is on: its own, or the one before it. */
function withPages(guide: ChatbotGuide) {
  let page = guide.href;
  return guide.steps.map((step) => {
    page = step.href ?? page;
    return { ...step, page };
  });
}

export function ChatbotGuideTour({
  guideKey,
  mayHaveUnsavedChanges,
  onClose,
}: ChatbotGuideTourProps) {
  const guide: ChatbotGuide = CHATBOT_GUIDES[guideKey];
  const navigate = useNavigate();
  const navigation = useNavigation();
  const { pathname, search } = useLocation();
  const [steps, setSteps] = useState(() => withPages(guide));
  const [stepIndex, setStepIndex] = useState(0);
  const step = steps[stepIndex];
  const { page } = step;
  const onPage = isGuidePage(page, pathname, search);
  const [needsConfirmation, setNeedsConfirmation] = useState(
    mayHaveUnsavedChanges && !onPage,
  );
  const [isReady, setIsReady] = useState(false);
  const [isUnavailable, setIsUnavailable] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [dialogHeight, setDialogHeight] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const openedPage = useRef<string | null>(null);
  const isSettled = onPage && navigation.state === "idle";

  useEffect(() => {
    if (needsConfirmation || openedPage.current === page) return;
    openedPage.current = page;
    if (!onPage) navigate(page);
  }, [navigate, needsConfirmation, onPage, page]);

  const goToStep = useCallback(
    (index: number) => {
      if (steps[index].page !== page) {
        setIsReady(false);
        setBox(null);
      }
      setStepIndex(index);
    },
    [page, steps],
  );

  // The merchant left the page. If they used the highlighted button to open
  // the guide's next page, carry on there. Otherwise, end the guide.
  useEffect(() => {
    if (!isReady || onPage) return;
    const next = steps.findIndex(
      (item, index) =>
        index > stepIndex &&
        item.page !== page &&
        isGuidePage(item.page, pathname, search),
    );
    if (next === -1) onClose();
    else goToStep(next);
  }, [goToStep, isReady, onClose, onPage, page, pathname, search, stepIndex, steps]);

  // Wait for the form, then explain instead of hanging if it never appears.
  useEffect(() => {
    if (needsConfirmation || isReady || isUnavailable) return;
    const check = () => {
      if (!isSettled || !findTarget(step.target)) return;
      // Some fields depend on the plan or on existing data, so skip those.
      setSteps((current) =>
        current.filter((item) => item.page !== page || findTarget(item.target)),
      );
      setIsReady(true);
    };
    check();
    const poll = window.setInterval(check, 100);
    const timeout = window.setTimeout(
      () => setIsUnavailable(true),
      isSettled ? FORM_WAIT_MS : NAVIGATION_WAIT_MS,
    );
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    };
  }, [isReady, isSettled, isUnavailable, needsConfirmation, page, step.target]);

  useEffect(() => {
    if (!isReady) return;
    const element = findTarget(step.target);
    if (!element) return;

    const field = element.matches(FIELD_SELECTOR)
      ? element
      : element.querySelector<HTMLElement>(FIELD_SELECTOR);
    field?.focus({ preventScroll: true });
    element.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
    // Browsers can drop a smooth scroll partway, which would leave the
    // highlight off screen. Once the page stops moving, jump there if needed.
    let lastTop: number | null = null;
    const ensureVisible = window.setInterval(() => {
      const { top, bottom } = element.getBoundingClientRect();
      const hasStopped = top === lastTop;
      lastTop = top;
      if (!hasStopped) return;
      if (bottom > 0 && top < window.innerHeight) {
        window.clearInterval(ensureVisible);
      } else {
        element.scrollIntoView({ block: "center", behavior: "instant" });
      }
    }, SCROLL_CHECK_MS);

    // Follow the field through scrolling, resizing and layout changes.
    let frame = 0;
    let last = "";
    const track = () => {
      const rect = element.getBoundingClientRect();
      const next = {
        top: rect.top - HIGHLIGHT_PADDING,
        left: rect.left - HIGHLIGHT_PADDING,
        width: rect.width + HIGHLIGHT_PADDING * 2,
        height: rect.height + HIGHLIGHT_PADDING * 2,
      };
      const key = `${Object.values(next).join()}|${window.innerWidth}|${window.innerHeight}`;
      if (key !== last) {
        last = key;
        setBox(next);
        setDialogHeight(dialogRef.current?.offsetHeight ?? 0);
      }
      frame = window.requestAnimationFrame(track);
    };
    track();
    return () => {
      window.clearInterval(ensureVisible);
      window.cancelAnimationFrame(frame);
    };
  }, [isReady, step]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const message = needsConfirmation
    ? {
        title: "Leave this page?",
        body: `"${guide.title}" opens on another page. Changes you haven't saved here will be lost.`,
      }
    : isUnavailable
      ? guide.unavailable
      : isReady
        ? step
        : { title: guide.title, body: "Opening the page…" };

  let position: React.CSSProperties | undefined;
  if (isReady && box) {
    const below = box.top + box.height + GAP;
    const above = box.top - GAP - dialogHeight;
    const fitsBelow = below + dialogHeight <= window.innerHeight - GAP;
    const width = Math.min(340, window.innerWidth - GAP * 2);
    position = {
      width,
      top: fitsBelow
        ? Math.max(GAP, below)
        : Math.max(GAP, Math.min(above, window.innerHeight - dialogHeight - GAP)),
      left: Math.max(
        GAP,
        Math.min(box.left, window.innerWidth - width - GAP),
      ),
    };
  }
  const isLastStep = stepIndex === steps.length - 1;

  return (
    <div className="smart-donate-guide">
      {isReady && box && (
        <div
          className="smart-donate-guide__highlight"
          style={box}
          aria-hidden="true"
        />
      )}
      <div
        ref={dialogRef}
        className={`smart-donate-guide__dialog${position ? "" : " smart-donate-guide__dialog--centered"}`}
        style={position}
        role="dialog"
        aria-labelledby="smart-donate-guide-title"
        aria-describedby="smart-donate-guide-body"
      >
        <button
          type="button"
          className="smart-donate-guide__close"
          aria-label="Close guide"
          onClick={onClose}
        >
          ×
        </button>
        <div aria-live="polite">
          {isReady && steps.length > 1 && (
            <p className="smart-donate-guide__progress">
              Step {stepIndex + 1} of {steps.length}
            </p>
          )}
          <h2 id="smart-donate-guide-title">{message.title}</h2>
          <p id="smart-donate-guide-body">{message.body}</p>
        </div>
        <div className="smart-donate-guide__controls">
          {needsConfirmation && (
            <>
              <button type="button" onClick={onClose}>
                Stay here
              </button>
              <button
                type="button"
                className="smart-donate-guide__primary"
                onClick={() => setNeedsConfirmation(false)}
              >
                Leave page
              </button>
            </>
          )}
          {isUnavailable && (
            <button
              type="button"
              className="smart-donate-guide__primary"
              onClick={onClose}
            >
              Close
            </button>
          )}
          {isReady && (
            <>
              {/* Going back to another page would lose what was typed. */}
              {steps[stepIndex - 1]?.page === page && (
                <button type="button" onClick={() => goToStep(stepIndex - 1)}>
                  Back
                </button>
              )}
              <button
                type="button"
                className="smart-donate-guide__primary"
                onClick={() =>
                  isLastStep ? onClose() : goToStep(stepIndex + 1)
                }
              >
                {isLastStep ? "Done" : "Next"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
