import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { SupportReplyAssist } from "../components/SupportReplyAssist";
import { SupportWorkspace } from "../components/SupportWorkspace";
import { getSupportAgent } from "../utils/support-auth.server";
import styles from "../styles/support.css?url";

type ConversationStatus =
  | "AI"
  | "WAITING_FOR_AGENT"
  | "ACTIVE_HUMAN_SUPPORT"
  | "CLOSED";

interface Project {
  id: string;
  name: string;
  color: string;
}

interface ConversationSummary {
  id: string;
  shop: string;
  project: Project;
  status: ConversationStatus;
  assignedAgent: { id: string; name: string; email: string } | null;
  updatedAt: string;
  lastMessage: { role: string; text: string; createdAt: string } | null;
  unread: boolean;
  priority: string;
  overdue: boolean;
}

interface ConversationMessage {
  id: string;
  role: string;
  text: string;
  senderName: string | null;
  createdAt: string;
}

function mergeConversationMessages(...groups: ConversationMessage[][]) {
  const byId = new Map<string, ConversationMessage>();
  for (const group of groups) {
    for (const message of group) byId.set(message.id, message);
  }
  return [...byId.values()].sort(
    (left, right) =>
      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime() ||
      left.id.localeCompare(right.id),
  );
}

const PROJECT_STORAGE_KEY = "support-project";

const LOGIN_ERRORS: Record<string, string> = {
  account_not_approved:
    "This account is not on the support team list. Use a different account, or ask your administrator to add your email.",
  email_not_verified:
    "This account's email address is not verified. Verify it, or use a different account.",
};

function ProjectTag({ project }: { project: Project }) {
  return (
    <span className="support-project-tag" style={{ "--project": project.color } as CSSProperties}>
      {project.name}
    </span>
  );
}

interface AgentOption {
  id: string;
  name: string;
  email: string;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error(`Support service returned HTTP ${response.status}.`);
  }
  if (!response.ok) {
    const error =
      typeof result === "object" &&
      result !== null &&
      "error" in result &&
      typeof result.error === "string"
        ? result.error
        : "Support request failed.";
    throw new Error(error);
  }
  return result as T;
}

export const links = () => [{ rel: "stylesheet", href: styles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const agent = await getSupportAgent(request);
  const error = new URL(request.url).searchParams.get("error");
  return {
    agent: agent ? { id: agent.id, name: agent.name, email: agent.email } : null,
    error,
  };
};

export default function SupportDashboard() {
  const { agent, error: loginError } = useLoaderData<typeof loader>();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const olderMessagesRef = useRef<ConversationMessage[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [status, setStatus] = useState<ConversationStatus>("AI");
  const [reply, setReply] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [projects, setProjects] = useState<(Project & { waiting: number })[]>([]);
  const [projectFilter, setProjectFilter] = useState("");

  useEffect(() => {
    try {
      setProjectFilter(window.localStorage.getItem(PROJECT_STORAGE_KEY) ?? "");
    } catch {
      // The inbox still works when the browser blocks storage.
    }
  }, []);

  const chooseProject = (id: string) => {
    setProjectFilter(id);
    try {
      window.localStorage.setItem(PROJECT_STORAGE_KEY, id);
    } catch {
      // The choice then lasts until the page is closed.
    }
  };

  useEffect(() => {
    if (!agent) return;
    let active = true;
    const refresh = async () => {
      try {
        const result = await fetchJson<{
          conversations: ConversationSummary[];
          agents: AgentOption[];
          projects: (Project & { waiting: number })[];
        }>(`/api/support/conversations?${new URLSearchParams({ q: query, status: filter, priority: priorityFilter, project: projectFilter })}`);
        if (!active) return;
        setConversations(result.conversations);
        setAgents(result.agents);
        setProjects(result.projects);
        // A project can be removed after it was saved as this browser's choice.
        if (projectFilter && !result.projects.some(({ id }) => id === projectFilter)) setProjectFilter("");
      } catch (refreshError) {
        if (active) {
          setError(
            refreshError instanceof Error
              ? refreshError.message
              : "Could not load conversations.",
          );
        }
      }
    };
    void refresh();
    const events = new EventSource("/api/support/events");
    events.onopen = () => void refresh();
    events.onmessage = () => void refresh();
    const reconciliation = window.setInterval(() => void refresh(), 15_000);
    events.onerror = () => {
      if (active) setError("Live updates are reconnecting.");
    };
    return () => {
      active = false;
      events.close();
      window.clearInterval(reconciliation);
    };
  }, [agent, query, filter, priorityFilter, projectFilter]);

  useEffect(() => {
    olderMessagesRef.current = [];
    setHasOlderMessages(false);
    setHistoryCursor(null);
    if (!agent || !selectedId) {
      setMessages([]);
      return;
    }
    let active = true;
    const load = async () => {
      try {
        const result = await fetchJson<{
          conversation: {
            status: ConversationStatus;
            messages: ConversationMessage[];
            hasMore: boolean;
            nextCursor: string | null;
          };
        }>(`/api/support/conversations/${encodeURIComponent(selectedId)}`);
        if (!active) return;
        setMessages(
          mergeConversationMessages(
            olderMessagesRef.current,
            result.conversation.messages,
          ),
        );
        setStatus(result.conversation.status);
        if (olderMessagesRef.current.length === 0) {
          setHasOlderMessages(result.conversation.hasMore);
          setHistoryCursor(result.conversation.nextCursor);
        }
        setError("");
      } catch (loadError) {
        if (active) {
          if (
            loadError instanceof Error &&
            loadError.message === "Conversation not found."
          ) {
            setSelectedId(null);
            setMessages([]);
            setError("");
            return;
          }
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load conversation.",
          );
        }
      }
    };
    void load();
    const events = new EventSource("/api/support/events");
    events.onmessage = () => void load();
    const reconciliation = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      events.close();
      window.clearInterval(reconciliation);
    };
  }, [agent, selectedId]);

  const loadOlderMessages = async () => {
    if (!selectedId || !historyCursor || loadingOlder) return;
    setLoadingOlder(true);
    setError("");
    try {
      const params = new URLSearchParams({ before: historyCursor });
      const result = await fetchJson<{
        conversation: {
          messages: ConversationMessage[];
          hasMore: boolean;
          nextCursor: string | null;
        };
      }>(
        `/api/support/conversations/${encodeURIComponent(selectedId)}?${params}`,
      );
      olderMessagesRef.current = mergeConversationMessages(
        result.conversation.messages,
        olderMessagesRef.current,
      );
      setMessages((current) =>
        mergeConversationMessages(result.conversation.messages, current),
      );
      setHasOlderMessages(result.conversation.hasMore);
      setHistoryCursor(result.conversation.nextCursor);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load older messages.",
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  const submitReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedId || !reply.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await fetchJson(`/api/support/conversations/${encodeURIComponent(selectedId)}`, {
        method: "POST",
        body: JSON.stringify({ message: reply }),
      });
      setReply("");
      const result = await fetchJson<{
        conversation: {
          status: ConversationStatus;
          messages: ConversationMessage[];
          hasMore: boolean;
          nextCursor: string | null;
        };
      }>(`/api/support/conversations/${encodeURIComponent(selectedId)}`);
      setMessages(
        mergeConversationMessages(
          olderMessagesRef.current,
          result.conversation.messages,
        ),
      );
      setStatus(result.conversation.status);
      if (olderMessagesRef.current.length === 0) {
        setHasOlderMessages(result.conversation.hasMore);
        setHistoryCursor(result.conversation.nextCursor);
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : "Could not send reply.",
      );
    } finally {
      setBusy(false);
    }
  };

  const updateConversation = async (body: object) => {
    if (!selectedId || busy) return;
    setBusy(true);
    setError("");
    try {
      await fetchJson("/api/support/conversations", {
        method: "POST",
        body: JSON.stringify({ ...body, conversationId: selectedId }),
      });
      const result = await fetchJson<{
        conversation: {
          status: ConversationStatus;
          messages: ConversationMessage[];
          hasMore: boolean;
          nextCursor: string | null;
        };
      }>(`/api/support/conversations/${encodeURIComponent(selectedId)}`);
      setStatus(result.conversation.status);
      setMessages(
        mergeConversationMessages(
          olderMessagesRef.current,
          result.conversation.messages,
        ),
      );
      if (olderMessagesRef.current.length === 0) {
        setHasOlderMessages(result.conversation.hasMore);
        setHistoryCursor(result.conversation.nextCursor);
      }
      const list = await fetchJson<{ conversations: ConversationSummary[] }>(
        `/api/support/conversations?${new URLSearchParams({ q: query, status: filter, priority: priorityFilter, project: projectFilter })}`,
      );
      setConversations(list.conversations);
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Could not update conversation.",
      );
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch("/api/support/auth/logout", { method: "POST" });
    window.location.assign("/support");
  };

  if (!agent) {
    return (
      <main className="support-login">
        <h1>Support inbox</h1>
        <p>Sign in with your approved support account to open the inbox.</p>
        {loginError && (
          <p role="alert" className="support-error">
            {LOGIN_ERRORS[loginError] ?? "Sign-in could not be completed. Please try again."}
          </p>
        )}
        <a className="support-primary-button" href="/api/support/auth/login">
          Sign in with your organization
        </a>
        <a className="support-secondary-link" href="/api/support/auth/login?switch=1">
          Use a different account
        </a>
      </main>
    );
  }

  const selected = conversations.find((item) => item.id === selectedId);

  return (
    <main className="support-app">
      <header className="support-topbar">
        <div>
          <h1>Support inbox</h1>
          <p>Signed in as {agent.name} · {agent.email}</p>
        </div>
        <button type="button" onClick={logout}>Sign out</button>
      </header>
      <div className="support-layout">
        <aside className="support-list" aria-label="Conversations">
          <h2>Conversations</h2>
          {projects.length > 1 && (
            <div className="support-projects" role="group" aria-label="Project">
              {[{ id: "", name: "All", color: "#202223", waiting: projects.reduce((sum, item) => sum + item.waiting, 0) }, ...projects].map((project) => (
                <button
                  type="button"
                  key={project.id}
                  aria-pressed={projectFilter === project.id}
                  style={{ "--project": project.color } as CSSProperties}
                  onClick={() => chooseProject(project.id)}
                >
                  {project.name}
                  {project.waiting > 0 && <b aria-label={`${project.waiting} waiting`}>{project.waiting}</b>}
                </button>
              ))}
            </div>
          )}
          <input aria-label="Search conversations" placeholder="Search store or message" value={query} maxLength={100} onChange={e => setQuery(e.target.value)} />
          <select aria-label="Status filter" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">All statuses</option><option value="ACTIVE_HUMAN_SUPPORT">Open</option>
            <option value="WAITING_FOR_AGENT">Pending</option><option value="CLOSED">Resolved</option>
          </select>
          <select aria-label="Priority filter" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            {["URGENT", "HIGH", "NORMAL", "LOW"].map(p => <option key={p}>{p}</option>)}
          </select>
          {conversations.length === 0 && (
            <p className="support-muted">No human-support conversations yet.</p>
          )}
          {conversations.map((conversation) => (
            <button
              type="button"
              key={conversation.id}
              className={`support-list-item${selectedId === conversation.id ? " is-selected" : ""}`}
              onClick={() => setSelectedId(conversation.id)}
            >
              <span className="support-list-heading">
                <strong>{conversation.shop}</strong>
                {conversation.unread && <span className="support-unread">New</span>}
              </span>
              <span>{conversation.lastMessage?.text || "No messages"}</span>
              <small>
                <ProjectTag project={conversation.project} />{" "}
                {conversation.priority} · {conversation.overdue ? "Reply overdue · " : ""}{conversation.status.replaceAll("_", " ")}
                {conversation.assignedAgent
                  ? ` · ${conversation.assignedAgent.name}`
                  : " · Unassigned"}
              </small>
            </button>
          ))}
        </aside>

        <section className="support-thread" aria-label="Selected conversation">
          {!selected && (
            <p className="support-muted">Choose a conversation to view its history.</p>
          )}
          {selected && (
            <>
              <header className="support-thread-header">
                <div>
                  <h2>{selected.shop}</h2>
                  <p><ProjectTag project={selected.project} /> {status.replaceAll("_", " ")}</p>
                </div>
                <label>
                  Assigned to
                  <select
                    value={selected.assignedAgent?.id || ""}
                    disabled={busy}
                    onChange={(event) =>
                      void updateConversation({
                        action: "assign",
                        agentId: event.target.value || null,
                      })
                    }
                  >
                    <option value="">Unassigned</option>
                    {agents.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </label>
              </header>
              {status === "WAITING_FOR_AGENT" &&
                (!selected.assignedAgent || selected.assignedAgent.id === agent.id) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void updateConversation({ action: "join" })}
                  >
                    {busy ? "Joining…" : "Join conversation"}
                  </button>
                )}
              <div className="support-messages" role="log" aria-live="polite">
                {hasOlderMessages && (
                  <button
                    type="button"
                    className="support-load-older"
                    onClick={() => void loadOlderMessages()}
                    disabled={loadingOlder}
                  >
                    {loadingOlder ? "Loading…" : "Load older messages"}
                  </button>
                )}
                {messages.map((item) => (
                  <article
                    key={item.id}
                    className={`support-message support-message--${item.role}`}
                  >
                    <div className="support-message-meta">
                      <strong>
                        {item.role === "user"
                          ? selected.shop
                          : item.senderName || (item.role === "system" ? "System" : "Agent")}
                      </strong>
                      <time dateTime={item.createdAt}>
                        {new Date(item.createdAt).toLocaleString()}
                      </time>
                    </div>
                    <p>{item.text}</p>
                  </article>
                ))}
              </div>
              <SupportWorkspace key={selected.id} conversationId={selected.id} />
              {status !== "CLOSED" ? (
                <form className="support-reply" onSubmit={submitReply}>
                  <textarea
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    maxLength={1000}
                    rows={3}
                    placeholder="Write a reply…"
                    aria-label="Reply to customer"
                  />
                  <SupportReplyAssist
                    conversationId={selected.id}
                    lastCustomerMessageId={
                      messages.filter((item) => item.role === "user" || item.role === "agent")
                        .at(-1)?.id ?? null
                    }
                    reply={reply}
                    onReplyChange={(next) => setReply(next.slice(0, 1000))}
                  />
                  <div>
                    <button type="submit" disabled={!reply.trim() || busy}>
                      {busy ? "Sending…" : "Reply"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void updateConversation({
                          action: "status",
                          status: "CLOSED",
                        })
                      }
                    >
                      Close conversation
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void updateConversation({
                      action: "status",
                      status: "WAITING_FOR_AGENT",
                    })
                  }
                >
                  Reopen conversation
                </button>
              )}
            </>
          )}
        </section>
      </div>
      {error && <p className="support-error" role="alert">{error}</p>}
    </main>
  );
}
