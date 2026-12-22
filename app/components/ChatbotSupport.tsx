import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { ChatbotGuideTour } from "./ChatbotGuideTour";
import { PrivacyPolicyContent } from "./PrivacyPolicyContent";
import {
  CHATBOT_ACTIONS,
  type ChatbotActionKey,
} from "../utils/chatbot-actions";
import { isChatbotGuideKey, type ChatbotGuideKey } from "../utils/chatbot-guides";
import { CHAT_SUPPORT_SYSTEM_MESSAGE } from "../utils/chatbot-support";

interface ChatMessage {
  id?: string;
  role: "merchant" | "assistant" | "agent" | "system";
  text: string;
  senderName?: string | null;
  createdAt?: string;
  handoff?: boolean;
  actionKey?: ChatbotActionKey | null;
  guideKey?: ChatbotGuideKey | null;
}

interface ApiMessage {
  id?: string;
  role?: string;
  text?: string;
  senderName?: string | null;
  handoff?: boolean;
  actionKey?: string | null;
  guideKey?: string | null;
  createdAt?: string;
}

interface ChatbotResponse {
  answer?: string;
  handoff?: boolean;
  actionKey?: string | null;
  guideKey?: string | null;
  suggestions?: unknown;
  conversationId?: string;
  status?: string;
  reviewDismissed?: boolean;
  delivered?: boolean;
  message?: string;
  messages?: ApiMessage[];
  hasMore?: boolean;
  nextCursor?: string | null;
  error?: string;
}

type ChatSupportStatus =
  | "AI"
  | "WAITING_FOR_AGENT"
  | "ACTIVE_HUMAN_SUPPORT"
  | "CLOSED";

interface ChatbotSupportProps {
  shop: string;
  starterQuestions: string[];
}

/** The API accepts 1,000 characters. This leaves room for the page name. */
const MAX_REPORT_LENGTH = 800;
const STORAGE_PREFIX = "smart-donate-chat-conversation";

function isChatbotActionKey(value: string): value is ChatbotActionKey {
  return Object.hasOwn(CHATBOT_ACTIONS, value);
}

function isApiChatRole(
  value: string | undefined,
): value is "user" | "assistant" | "agent" | "system" {
  return (
    value === "user" ||
    value === "assistant" ||
    value === "agent" ||
    value === "system"
  );
}

function toSupportStatus(value: string | undefined): ChatSupportStatus {
  return value === "AI" ||
    value === "WAITING_FOR_AGENT" ||
    value === "ACTIVE_HUMAN_SUPPORT" ||
    value === "CLOSED"
    ? value
    : "CLOSED";
}

function toChatMessage(message: ApiMessage): ChatMessage | null {
  if (
    !isApiChatRole(message.role) ||
    typeof message.text !== "string"
  ) {
    return null;
  }

  return {
    id: message.id,
    role:
      message.role === "user"
        ? "merchant"
        : message.role,
    text: message.text,
    senderName: message.senderName,
    createdAt: message.createdAt,
    handoff: message.handoff === true,
    actionKey:
      typeof message.actionKey === "string" &&
      isChatbotActionKey(message.actionKey)
        ? message.actionKey
        : null,
    guideKey: isChatbotGuideKey(message.guideKey) ? message.guideKey : null,
  };
}

function mergeChatMessages(...groups: ChatMessage[][]) {
  const seen = new Set<string>();
  const merged: ChatMessage[] = [];
  for (const group of groups) {
    for (const message of group) {
      if (message.id && seen.has(message.id)) continue;
      if (message.id) seen.add(message.id);
      merged.push(message);
    }
  }
  return merged;
}

async function readChatbotResponse(response: Response): Promise<ChatbotResponse> {
  if (response.redirected) {
    throw new Error(
      "Your admin session may have expired. Refresh the page and try again.",
    );
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      response.status >= 500
        ? "Could not connect to support. Please try again."
        : "Could not read the response. Please try again.",
    );
  }

  if (typeof result !== "object" || result === null || Array.isArray(result)) {
    throw new Error(
      "The assistant returned an unexpected response. Refresh the page and try again.",
    );
  }

  return result as ChatbotResponse;
}

export function ChatbotSupport({
  shop,
  starterQuestions,
}: ChatbotSupportProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [activeGuide, setActiveGuide] = useState<ChatbotGuideKey | null>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const pageEdited = useRef(false);
  const storageKey = `${STORAGE_PREFIX}:${shop}`;
  const [isOpen, setIsOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [suggestions, setSuggestions] = useState(starterQuestions);
  const olderMessagesRef = useRef<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [supportStatus, setSupportStatus] = useState<ChatSupportStatus>("AI");
  const [reviewDismissed, setReviewDismissed] = useState(false);
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [error, setError] = useState("");
  const [isReporting, setIsReporting] = useState(false);
  const privacyRef = useRef<HTMLDialogElement>(null);
  const handoffInFlight = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const olderScrollPosition = useRef<{ height: number; top: number } | null>(null);

  useEffect(() => {
    const openChat = (event: Event) => {
      setIsOpen(true);
      if (event instanceof CustomEvent && event.detail === "report") {
        setIsReporting(true);
      }
    };
    window.addEventListener("smart-donate:open-chat", openChat);
    const savedConversationId = window.sessionStorage.getItem(storageKey);
    if (!savedConversationId) {
      return () => window.removeEventListener("smart-donate:open-chat", openChat);
    }

    let active = true;
    setIsLoadingHistory(true);
    fetch(
      `/api/chatbot?conversationId=${encodeURIComponent(savedConversationId)}`,
    )
      .then(async (response) => {
        const result = await readChatbotResponse(response);
        if (response.status === 400 || response.status === 404) {
          window.sessionStorage.removeItem(storageKey);
          setConversationId(null);
          return;
        }
        if (!response.ok) {
          throw new Error(result.error || "Could not load chat history.");
        }
        if (!active) return;

        const restoredMessages = Array.isArray(result.messages)
          ? result.messages
              .map(toChatMessage)
              .filter((entry): entry is ChatMessage => entry !== null)
          : [];
        olderMessagesRef.current = [];
        setHasOlderMessages(result.hasMore === true);
        setHistoryCursor(result.nextCursor || null);
        setConversationId(result.conversationId || savedConversationId);
        setSupportStatus(toSupportStatus(result.status));
        setReviewDismissed(result.reviewDismissed === true);
        setMessages(restoredMessages);
      })
      .catch((historyError) => {
        if (!active) return;
        setError(
          historyError instanceof Error
            ? historyError.message
            : "Could not load chat history.",
        );
      })
      .finally(() => {
        if (active) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
      window.removeEventListener("smart-donate:open-chat", openChat);
    };
  }, [storageKey]);

  useEffect(() => {
    if (!conversationId || !isOpen) return;
    let active = true;
    const events = new EventSource(
      `/api/chatbot/events?conversationId=${encodeURIComponent(conversationId)}`,
    );
    const refreshHistory = () => {
      fetch(`/api/chatbot?conversationId=${encodeURIComponent(conversationId)}`)
        .then(readChatbotResponse)
        .then((result) => {
          if (!active || !Array.isArray(result.messages)) return;
          setMessages(
            mergeChatMessages(
              olderMessagesRef.current,
              result.messages
                .map(toChatMessage)
                .filter((entry): entry is ChatMessage => entry !== null),
            ),
          );
          if (olderMessagesRef.current.length === 0) {
            setHasOlderMessages(result.hasMore === true);
            setHistoryCursor(result.nextCursor || null);
          }
          setSupportStatus(toSupportStatus(result.status));
          setReviewDismissed((dismissed) => dismissed || result.reviewDismissed === true);
        })
        // Background refreshes retry automatically. Keep the existing history
        // visible without repeatedly showing an error in the conversation.
        .catch(() => {});
    };
    events.onmessage = refreshHistory;
    refreshHistory();
    const reconciliation = window.setInterval(refreshHistory, 15_000);
    return () => {
      active = false;
      events.close();
      window.clearInterval(reconciliation);
    };
  }, [conversationId, isOpen]);

  const dismissReview = async () => {
    if (!conversationId || reviewSaving) return;
    setReviewSaving(true);
    setReviewError("");
    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismissReview", conversationId }),
      });
      if (!response.ok) throw new Error("Could not save your choice. Please try again.");
      setReviewDismissed(true);
    } catch {
      setReviewError("Could not save your choice. Please try again.");
    } finally {
      setReviewSaving(false);
    }
  };

  // Forms keep their own state, so treat any typing outside the chat as a
  // possible unsaved change and ask before a guide leaves the page.
  useEffect(() => {
    pageEdited.current = false;
    const markEdited = (event: Event) => {
      if (!event.composedPath().includes(widgetRef.current as EventTarget)) {
        pageEdited.current = true;
      }
    };
    document.addEventListener("input", markEdited, true);
    document.addEventListener("change", markEdited, true);
    return () => {
      document.removeEventListener("input", markEdited, true);
      document.removeEventListener("change", markEdited, true);
    };
  }, [pathname]);

  const startGuide = (guideKey: ChatbotGuideKey) => {
    setIsOpen(false);
    setActiveGuide(guideKey);
  };
  const closeGuide = useCallback(() => setActiveGuide(null), []);

  useEffect(() => {
    // The box is disabled while sending, which drops focus, so restore it.
    if (isOpen && !isSending) inputRef.current?.focus();
  }, [isOpen, isReporting, isSending]);

  useEffect(() => {
    if (historyRef.current) {
      if (olderScrollPosition.current) {
        historyRef.current.scrollTop =
          olderScrollPosition.current.top +
          historyRef.current.scrollHeight - olderScrollPosition.current.height;
        olderScrollPosition.current = null;
        return;
      }
      historyRef.current.scrollTop = historyRef.current.scrollHeight;
    }
  }, [isOpen, messages, isSending]);

  const talkToHuman = async (report?: string) => {
    if (handoffInFlight.current || isSending || supportStatus !== "AI") return;
    handoffInFlight.current = true;
    setError("");
    setIsSending(true);
    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "human",
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const result = await readChatbotResponse(response);
      if (!response.ok) {
        throw new Error(result.error || "Could not connect to human support.");
      }
      if (
        result.status !== "WAITING_FOR_AGENT" &&
        result.status !== "ACTIVE_HUMAN_SUPPORT"
      ) {
        throw new Error("Support could not be connected. Please try again.");
      }
      setSupportStatus(result.status);
      if (result.conversationId) {
        window.sessionStorage.setItem(storageKey, result.conversationId);
        setConversationId(result.conversationId);
        if (report) {
          const reportResponse = await fetch("/api/chatbot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: report,
              conversationId: result.conversationId,
            }),
          });
          const sent = await readChatbotResponse(reportResponse);
          if (!reportResponse.ok || !sent.delivered) {
            throw new Error(
              sent.error ||
                "You're connected to support, but your report wasn't sent. Choose Send to try again.",
            );
          }
          setMessage("");
          setIsReporting(false);
        }
        // The API stores the confirmation in history. Reload it immediately so
        // the customer sees feedback without waiting for SSE reconciliation.
        const historyResponse = await fetch(
          `/api/chatbot?conversationId=${encodeURIComponent(result.conversationId)}`,
        );
        const history = await readChatbotResponse(historyResponse);
        if (!historyResponse.ok) {
          throw new Error(history.error || "Your support request was sent, but the chat could not refresh.");
        }
        if (Array.isArray(history.messages)) {
          setMessages(
            mergeChatMessages(
              olderMessagesRef.current,
              history.messages
                .map(toChatMessage)
                .filter((entry): entry is ChatMessage => entry !== null),
            ),
          );
        }
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not connect to human support.",
      );
    } finally {
      handoffInFlight.current = false;
      setIsSending(false);
    }
  };

  // A report can only start a support chat. Once one is open, messages
  // already go to the support team.
  const showReport = isReporting && supportStatus === "AI";

  const returnToAI = async () => {
    if (
      isSending ||
      !conversationId ||
      (supportStatus !== "WAITING_FOR_AGENT" &&
        supportStatus !== "ACTIVE_HUMAN_SUPPORT")
    ) {
      return;
    }

    setError("");
    setIsSending(true);
    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ai", conversationId }),
      });
      const result = await readChatbotResponse(response);
      if (!response.ok || result.status !== "AI") {
        throw new Error(result.error || "Could not return to AI support.");
      }
      setSupportStatus("AI");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not return to AI support.",
      );
    } finally {
      setIsSending(false);
    }
  };

  const loadOlderMessages = async () => {
    if (!conversationId || !historyCursor || isLoadingOlder) return;
    setIsLoadingOlder(true);
    try {
      const params = new URLSearchParams({
        conversationId,
        before: historyCursor,
      });
      const response = await fetch(`/api/chatbot?${params.toString()}`);
      const result = await readChatbotResponse(response);
      if (!response.ok || !Array.isArray(result.messages)) {
        throw new Error(result.error || "Could not load older messages.");
      }
      const older = result.messages
        .map(toChatMessage)
        .filter((entry): entry is ChatMessage => entry !== null);
      if (historyRef.current) {
        olderScrollPosition.current = {
          height: historyRef.current.scrollHeight,
          top: historyRef.current.scrollTop,
        };
      }
      olderMessagesRef.current = mergeChatMessages(
        older,
        olderMessagesRef.current,
      );
      setMessages((current) => mergeChatMessages(older, current));
      setHasOlderMessages(result.hasMore === true);
      setHistoryCursor(result.nextCursor || null);
    } catch (historyError) {
      setError(
        historyError instanceof Error
          ? historyError.message
          : "Could not load older messages.",
      );
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const startNewChat = async () => {
    if (
      supportStatus === "WAITING_FOR_AGENT" ||
      supportStatus === "ACTIVE_HUMAN_SUPPORT"
    ) {
      return;
    }
    if (conversationId && supportStatus === "AI") {
      setIsSending(true);
      setError("");
      try {
        const response = await fetch("/api/chatbot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "clear", conversationId }),
        });
        const result = await readChatbotResponse(response);
        if (!response.ok) {
          throw new Error(result.error || "Could not clear this conversation.");
        }
      } catch (clearError) {
        setError(
          clearError instanceof Error
            ? clearError.message
            : "Could not clear this conversation.",
        );
        setIsSending(false);
        return;
      }
      setIsSending(false);
    }

    window.sessionStorage.removeItem(storageKey);
    olderMessagesRef.current = [];
    setConversationId(null);
    setHasOlderMessages(false);
    setHistoryCursor(null);
    setSupportStatus("AI");
    setReviewDismissed(false);
    setReviewError("");
    setMessages([]);
    setSuggestions(starterQuestions);
    setIsReporting(false);
    setMessage("");
    setError("");
  };

  const submitMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (showReport) {
      const details = message.trim();
      if (details) {
        void talkToHuman(`Problem report (page: ${pathname})\n\n${details}`);
      }
      return;
    }
    void sendMessage(message);
  };

  const sendOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Shift+Enter adds a line. Enter also confirms text in some keyboards.
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };

  const sendMessage = async (text: string) => {
    const question = text.trim();
    if (
      !question ||
      isSending
    ) return;

    setError("");
    setSuggestions([]);
    setMessages((current) => [
      ...current,
      { role: "merchant", text: question },
    ]);
    setIsSending(true);

    try {
      const response = await fetch("/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: question,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const result = await readChatbotResponse(response);

      if (!response.ok) {
        throw new Error(
          result.error || "The assistant could not answer. Please try again.",
        );
      }
      if (
        result.status === "WAITING_FOR_AGENT" ||
        result.status === "ACTIVE_HUMAN_SUPPORT"
      ) {
        setSupportStatus(result.status);
      }
      if (result.delivered && result.conversationId) {
        window.sessionStorage.setItem(storageKey, result.conversationId);
        setConversationId(result.conversationId);
        setMessage("");
        return;
      }
      if (typeof result.answer !== "string" || !result.answer) {
        throw new Error(
          "The assistant returned an empty response. Please talk to a human.",
        );
      }

      const answer = result.answer;
      const nextConversationId = result.conversationId || conversationId;
      if (nextConversationId) {
        window.sessionStorage.setItem(storageKey, nextConversationId);
        setConversationId(nextConversationId);
      }
      setSupportStatus("AI");
      setMessage("");
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: answer,
          handoff: result.handoff,
          actionKey:
            typeof result.actionKey === "string" &&
            isChatbotActionKey(result.actionKey)
              ? result.actionKey
              : null,
          guideKey: isChatbotGuideKey(result.guideKey) ? result.guideKey : null,
        },
      ]);
      setSuggestions(
        Array.isArray(result.suggestions)
          ? result.suggestions.filter((item) => typeof item === "string")
          : [],
      );
      if (isChatbotGuideKey(result.guideKey)) startGuide(result.guideKey);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "The assistant could not answer. Please try again or talk to a human.",
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <>
    {activeGuide && (
      <ChatbotGuideTour
        key={activeGuide}
        guideKey={activeGuide}
        mayHaveUnsavedChanges={pageEdited.current}
        onClose={closeGuide}
      />
    )}
    <div className="smart-donate-chatbot" ref={widgetRef}>
      {isOpen && (
        <section
          className="smart-donate-chatbot__panel"
          role="dialog"
          aria-labelledby="smart-donate-chatbot-title"
        >
          <header className="smart-donate-chatbot__header">
            <div>
              <h2 id="smart-donate-chatbot-title">Smart Donate Assistant</h2>
              <p>
                {supportStatus === "WAITING_FOR_AGENT"
                  ? "Waiting for a support agent"
                  : supportStatus === "ACTIVE_HUMAN_SUPPORT"
                    ? "Connected to human support"
                    : supportStatus === "CLOSED"
                      ? "This support conversation is closed"
                      : "Ask about setup, campaigns, subscriptions, and receipts."}
              </p>
            </div>
            <button
              type="button"
              className="smart-donate-chatbot__icon-button"
              aria-label="Close chat"
              onClick={() => setIsOpen(false)}
            >
              ×
            </button>
          </header>

          <div
            ref={historyRef}
            className="smart-donate-chatbot__history"
            role="log"
            aria-live="polite"
            aria-label="Chat history"
          >
            {hasOlderMessages && (
              <button
                type="button"
                className="smart-donate-chatbot__load-older"
                onClick={loadOlderMessages}
                disabled={isLoadingOlder}
              >
                {isLoadingOlder ? "Loading…" : "Load older messages"}
              </button>
            )}
            {isLoadingHistory && (
              <p className="smart-donate-chatbot__status" role="status">
                Loading your chat…
              </p>
            )}
            {messages.every((item) => item.role === "system") && !isLoadingHistory && supportStatus !== "CLOSED" && (
              <p className="smart-donate-chatbot__welcome">
                {supportStatus === "WAITING_FOR_AGENT"
                  ? "Waiting for an agent. You can keep messaging here."
                  : supportStatus === "ACTIVE_HUMAN_SUPPORT"
                    ? "A support agent is here. Continue messaging below."
                    : "Hi! What can I help you with today?"}
              </p>
            )}
            {messages
              .filter((item) => item.role !== "system")
              .map((item, index) => {
              const action = item.actionKey
                ? CHATBOT_ACTIONS[item.actionKey]
                : null;

              return (
                <article
                  key={`${item.role}-${index}`}
                  className={`smart-donate-chatbot__message smart-donate-chatbot__message--${item.role}`}
                >
                  {item.role === "agent" && (
                    <strong className="smart-donate-chatbot__sender">
                      {item.senderName || "Support agent"}
                    </strong>
                  )}
                  <p>{item.text}</p>
                  {action && (
                    <button
                      type="button"
                      className="smart-donate-chatbot__page-action"
                      onClick={() => navigate(action.href)}
                    >
                      Open {action.label} →
                    </button>
                  )}
                  {item.guideKey && (
                    <button
                      type="button"
                      className="smart-donate-chatbot__page-action"
                      onClick={() => startGuide(item.guideKey!)}
                    >
                      Show me the steps →
                    </button>
                  )}
                </article>
              );
              })}
            {supportStatus === "CLOSED" && (
              <>
                <p className="smart-donate-chatbot__message smart-donate-chatbot__message--system" role="status">
                  {CHAT_SUPPORT_SYSTEM_MESSAGE.CLOSED_BY_SUPPORT}
                </p>
                {!reviewDismissed && (
                  <section className="smart-donate-chatbot__review" aria-label="App review request">
                    <strong>Thank you for contacting Smart Donate Support!</strong>
                    <p>We value your feedback. Please take a moment to share your experience by rating and reviewing Smart Donate on the Shopify App Store.</p>
                    <div className="smart-donate-chatbot__review-actions">
                      <a href="https://apps.shopify.com/smart-donate-recurring-receipt" target="_blank" rel="noopener noreferrer"
                        onClick={() => void dismissReview()}>Rate &amp; Review App</a>
                      <button type="button" disabled={reviewSaving} onClick={() => void dismissReview()}>Dismiss</button>
                    </div>
                    {reviewError && <p role="alert">{reviewError}</p>}
                  </section>
                )}
              </>
            )}
            {isSending && supportStatus === "AI" && (
              <p className="smart-donate-chatbot__status" role="status">
                Thinking…
              </p>
            )}
            {supportStatus === "AI" &&
              !isSending &&
              !isLoadingHistory &&
              suggestions.length > 0 && (
                <div
                  className="smart-donate-chatbot__suggestions"
                  role="group"
                  aria-label="Suggested questions"
                >
                  {suggestions.map((suggestion) => (
                    <button
                      type="button"
                      key={suggestion}
                      onClick={() => void sendMessage(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}
          </div>

          {error && (
            <p className="smart-donate-chatbot__error" role="alert">
              {error}
            </p>
          )}

          <form className="smart-donate-chatbot__form" onSubmit={submitMessage}>
            <label
              className="smart-donate-chatbot__visually-hidden"
              htmlFor="smart-donate-chat-question"
            >
              {showReport ? "Describe the problem" : "Message"}
            </label>
            {showReport && (
              <p className="smart-donate-chatbot__report-note">
                <strong>Report a problem</strong>
                Tell us what you did and what went wrong. Our support team
                replies in this chat, and we include the page you&apos;re on.
              </p>
            )}
            <textarea
              ref={inputRef}
              id="smart-donate-chat-question"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={sendOnEnter}
              maxLength={showReport ? MAX_REPORT_LENGTH : 1000}
              rows={2}
              placeholder={
                showReport ? "What went wrong?" : "Type your message…"
              }
              disabled={
                isSending ||
                isLoadingHistory ||
                supportStatus === "CLOSED"
              }
            />
            <div className="smart-donate-chatbot__form-controls">
              <button
                type="button"
                className="smart-donate-chatbot__privacy-link"
                onClick={() => privacyRef.current?.showModal()}
              >
                Privacy policy
              </button>
              <button
                type="submit"
                className="smart-donate-chatbot__send"
                disabled={
                  !message.trim() ||
                  isSending ||
                  isLoadingHistory ||
                  supportStatus === "CLOSED"
                }
              >
                {isSending ? "Sending…" : showReport ? "Send report" : "Send"}
              </button>
            </div>
          </form>

          <footer className="smart-donate-chatbot__footer">
            {supportStatus !== "CLOSED" && (
              <button
                type="button"
                className="smart-donate-chatbot__human-button"
                onClick={() =>
                  void (supportStatus === "AI" ? talkToHuman() : returnToAI())
                }
                disabled={isSending}
              >
                {supportStatus === "AI"
                  ? isSending
                    ? "Connecting…"
                    : "Talk to a Human"
                  : "Back to AI assistant"}
              </button>
            )}
            {supportStatus === "AI" && (
              <button
                type="button"
                className="smart-donate-chatbot__text-button"
                onClick={() => setIsReporting((current) => !current)}
                disabled={isSending}
              >
                {showReport ? "Cancel report" : "Report a problem"}
              </button>
            )}
            {messages.length > 0 &&
              (supportStatus === "AI" || supportStatus === "CLOSED") && (
                <button
                  type="button"
                  className="smart-donate-chatbot__text-button"
                  onClick={startNewChat}
                  disabled={isSending}
                >
                  New chat
                </button>
              )}
          </footer>
          <dialog
            ref={privacyRef}
            className="smart-donate-chatbot__privacy"
            aria-labelledby="smart-donate-privacy-title"
          >
            <header>
              <h2 id="smart-donate-privacy-title">Privacy policy</h2>
              <button
                type="button"
                className="smart-donate-chatbot__icon-button"
                aria-label="Close privacy policy"
                onClick={() => privacyRef.current?.close()}
              >
                ×
              </button>
            </header>
            {/* Focusable so the text can be scrolled with the keyboard. */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <div className="smart-donate-chatbot__privacy-body" tabIndex={0}>
              <section>
                <h2>About this chat</h2>
                <p>
                  We keep chat history for up to 30 days after the last
                  message. Some questions are answered by an outside AI
                  service, so avoid sharing private store, order, customer or
                  donor details.
                </p>
              </section>
              <PrivacyPolicyContent />
            </div>
          </dialog>
        </section>
      )}

      <button
        type="button"
        className="smart-donate-chatbot__launcher"
        aria-label={
          isOpen ? "Close Smart Donate chat" : "Open Smart Donate chat"
        }
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        {isOpen ? (
          <span aria-hidden="true">×</span>
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="25"
            height="25"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z" />
          </svg>
        )}
      </button>
    </div>
    </>
  );
}
