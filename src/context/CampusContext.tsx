import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createInitialCampusState } from '../data/seedData';
import type { CampusStateSnapshot, UserProfile, UserRole } from '../types/campus';

interface IntegrationStatus {
  geminiConfigured: boolean;
  supabaseConfigured: boolean;
  githubConfigured: boolean;
}

interface CampusContextValue {
  state: CampusStateSnapshot;
  integrations: IntegrationStatus;
  currentUser: UserProfile;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  switchRolePreview: (role: UserRole) => void;
  setCurrentUser: (user: UserProfile) => void;
  refreshState: () => Promise<void>;
  toast: string | null;
  showToast: (msg: string) => void;
}

const CampusContext = createContext<CampusContextValue | null>(null);

export const CampusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<CampusStateSnapshot>(() => createInitialCampusState());
  const [integrations, setIntegrations] = useState<IntegrationStatus>({
    geminiConfigured: false,
    supabaseConfigured: false,
    githubConfigured: false,
  });
  const [currentUserId, setCurrentUserId] = useState<string>('stu-priya');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const saved = window.localStorage.getItem('cc-theme');
        if (saved === 'dark' || saved === 'light') return saved;
      }
    } catch {
      // Ignore storage access errors in restricted preview iframes
    }
    return 'light';
  });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('cc-theme', theme);
    } catch {
      // Ignore storage access errors in restricted preview iframes
    }
  }, [theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) return;
      const data = (await res.json()) as {
        state: CampusStateSnapshot;
        integrations: IntegrationStatus;
      };
      if (data.state) setState(data.state);
      if (data.integrations) setIntegrations(data.integrations);
    } catch {
      // Keep deterministic seed state if server is still booting
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  // Subscribe to real-time SSE Web Push alerts for Critical announcements
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/notifications/stream');
    es.addEventListener('critical_announcement', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          announcement?: { title?: string; aiSummary?: string; body?: string; targetAudience?: string };
        };
        const title = data.announcement?.title || 'Critical Campus Alert';
        const body = data.announcement?.aiSummary || data.announcement?.body || '';
        showToast(`CRITICAL ALERT: ${title}`);
        void refreshState();
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(`🚨 CRITICAL: ${title}`, {
            body: `${data.announcement?.targetAudience || ''} — ${body.slice(0, 140)}`,
          });
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });
    return () => es.close();
  }, [refreshState, showToast]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const currentUser =
    state.users.find((u) => u.id === currentUserId) ||
    state.users[0];

  const switchRolePreview = useCallback(
    (role: UserRole) => {
      const match = state.users.find((u) => u.role === role && u.status === 'active') || state.users[0];
      setCurrentUserId(match.id);
    },
    [state.users]
  );

  const setCurrentUser = useCallback((user: UserProfile) => {
    setCurrentUserId(user.id);
  }, []);

  return (
    <CampusContext.Provider
      value={{
        state,
        integrations,
        currentUser,
        theme,
        toggleTheme,
        switchRolePreview,
        setCurrentUser,
        refreshState,
        toast,
        showToast,
      }}
    >
      {children}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 right-5 z-50 max-w-sm rounded-lg border border-[#E5E2DC] dark:border-[#26292E] bg-[#18181B] dark:bg-[#F4F4F5] text-[#F7F6F2] dark:text-[#18181B] px-4 py-3 text-sm font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </CampusContext.Provider>
  );
};

export function useCampus(): CampusContextValue {
  const ctx = useContext(CampusContext);
  if (!ctx) throw new Error('useCampus must be used inside CampusProvider');
  return ctx;
}
