import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Heart, Loader2, Sparkles, X } from 'lucide-react';
import {
  AiAttachment,
  AiDesignerView,
  buildManualMultiScreens,
  buildManualTemplateBlocks,
  ManualStarterTemplate,
} from './components/AiDesignerView';
import { AiPageRenderer } from './components/AiPageRenderer';
import { BuiltInAppRenderer } from './components/apps/BuiltInAppRenderer';
import { AuthLockScreen } from './components/AuthLockScreen';
import { ChannelShowcaseView } from './components/ChannelShowcaseView';
import { CollectionsView } from './components/CollectionsView';
import { ConfettiCannonOverlay } from './components/ConfettiCannonOverlay';
import { EmptyStateCardsIllustration } from './components/CozyIllustrations';
import { CustomizeChannelView } from './components/CustomizeChannelView';
import { HelpView } from './components/HelpView';
import { InviteUsersModal } from './components/InviteUsersModal';
import { LeaderboardView } from './components/LeaderboardView';
import { MemoriesView } from './components/MemoriesView';
import { OnboardingFlow } from './components/OnboardingFlow';
import { PagesLibraryView } from './components/PagesLibraryView';
import { PostCard } from './components/PostCard';
import { PostLightboxModal } from './components/PostLightboxModal';
import { ProfileDashboardView } from './components/ProfileDashboardView';
import { Sidebar } from './components/Sidebar';
import { StatusViewerModal, StatusViewerTarget } from './components/StatusViewerModal';
import { StudioView } from './components/StudioView';
import { TopNav } from './components/TopNav';
import {
  AiAppScreen,
  AiBlockItem,
  AiCustomPage,
  AiPageBlock,
  AiPageTheme,
  MINI_APP_CATALOG,
} from './types/apps';
import {
  BuiltInAppId,
  ChannelCollection,
  ChannelInviteNotification,
  ChannelPost,
  ChannelProfile,
  ChannelVisibility,
  CustomThemePalette,
  DEFAULT_COLLECTIONS,
  DEFAULT_PROFILE,
  NavSection,
  PublicChannelAccount,
  UiLanguage,
  UserStatusInfo,
} from './types/channel';
import { createSamplePosts } from './utils/sampleContent';
import {
  DEFAULT_ENABLED_APPS,
  MiniAppStateMap,
  configureCloudMediaSync,
  deleteMediaBlob,
  deleteVideoBlob,
  getSavedSessionToken,
  loadChannelData,
  saveAiPages,
  saveCollections,
  saveEnabledApps,
  saveFullChannelData,
  saveMiniAppState,
  savePosts,
  saveProfile,
  saveSessionToken,
  uploadHostedAppBundle,
} from './utils/storage';

interface VisitorChannelSession {
  channel: PublicChannelAccount;
  canEdit: boolean;
  snapshot: {
    profile?: Partial<ChannelProfile>;
    collections?: ChannelCollection[];
    posts?: ChannelPost[];
    aiPages?: AiCustomPage[];
  } | null;
}

interface BackgroundAiJob {
  id: string;
  kind: 'create' | 'edit';
  label: string;
  channelId: string;
  targetPageId?: string;
  status: 'running' | 'completed' | 'error';
  errorMessage?: string;
  createdAt: number;
}

async function shrinkAvatarForSync(dataUrl: string | null): Promise<string | null> {
  if (!dataUrl) return null;
  if (dataUrl.length < 340_000) return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const size = 220;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl.slice(0, 390_000));
        return;
      }
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export default function App() {
  const [authToken, setAuthToken] = useState<string | null>(() => getSavedSessionToken());
  const [activeChannel, setActiveChannel] = useState<PublicChannelAccount | null>(null);
  const [restoringSession, setRestoringSession] = useState<boolean>(() => Boolean(getSavedSessionToken()));
  const [publicChannels, setPublicChannels] = useState<PublicChannelAccount[]>([]);
  const [lockScreenLang, setLockScreenLang] = useState<UiLanguage>('ar');

  const [ready, setReady] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);

  const [profile, setProfile] = useState<ChannelProfile>(DEFAULT_PROFILE);
  const [collections, setCollections] = useState<ChannelCollection[]>(DEFAULT_COLLECTIONS);
  const [posts, setPosts] = useState<ChannelPost[]>([]);
  const [enabledApps, setEnabledApps] = useState<BuiltInAppId[]>(DEFAULT_ENABLED_APPS);
  const [aiPages, setAiPages] = useState<AiCustomPage[]>([]);
  const [miniAppState, setMiniAppState] = useState<MiniAppStateMap>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const [lightboxPostId, setLightboxPostId] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<ChannelPost | null>(null);

  // Visitor / Invites / Status Viewer / Confetti Rank Celebration state
  const [visitorView, setVisitorView] = useState<VisitorChannelSession | null>(null);
  const [invites, setInvites] = useState<ChannelInviteNotification[]>([]);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [statusViewerTarget, setStatusViewerTarget] = useState<StatusViewerTarget | null>(null);
  const [aiPageNotices, setAiPageNotices] = useState<Record<string, string>>({});
  const [aiJobs, setAiJobs] = useState<BackgroundAiJob[]>([]);
  const [celebrationRank, setCelebrationRank] = useState<number | null>(null);
  const [pendingCelebrationRank, setPendingCelebrationRank] = useState<number | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const code = new URLSearchParams(window.location.search).get('invite')?.trim();
    return code || null;
  });

  const processingRankAckRef = useRef<string | null>(null);
  const autoRedeemedCodeRef = useRef<string | null>(null);
  const activeSectionRef = useRef<NavSection>(activeSection);
  activeSectionRef.current = activeSection;
  const activeChannelIdRef = useRef<string | null>(activeChannel?.id ?? null);
  activeChannelIdRef.current = activeChannel?.id ?? null;

  const handleCloseLightbox = useCallback(() => {
    setLightboxPostId(null);
  }, []);

  const handleLockChannel = useCallback(() => {
    saveSessionToken(null);
    configureCloudMediaSync(null, null);
    setAuthToken(null);
    setActiveChannel(null);
    setRestoringSession(false);
    setVisitorView(null);
    setInvites([]);
    setInviteModalOpen(false);
    setStatusViewerTarget(null);
    setCelebrationRank(null);
    setPendingCelebrationRank(null);
    setReady(false);
    setLightboxPostId(null);
    setEditingPost(null);
    setSearchQuery('');
  }, []);

  const handleDeleteChannel = useCallback(async () => {
    if (!authToken) return;
    const res = await fetch('/api/channels/me', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        data?.error || (lang === 'ar' ? 'تعذر حذف القناة. حاولي مرة أخرى.' : 'Could not delete the channel.')
      );
    }
    handleLockChannel();
  }, [authToken, handleLockChannel]);

  const evaluateRankTransition = useCallback(
    async (channel: PublicChannelAccount, tokenOverride?: string) => {
      const token = tokenOverride ?? authToken;
      if (!token || !channel || typeof channel.lastSeenRank !== 'number' || channel.rank <= 0) {
        return;
      }
      if (channel.rank === channel.lastSeenRank) return;

      const ackKey = `${channel.id}:${channel.rank}:${channel.lastSeenRank}`;
      if (processingRankAckRef.current === ackKey) return;
      processingRankAckRef.current = ackKey;

      // Higher rank means lower number (e.g. Rank #1 is higher than Rank #2).
      // Queue celebration so confetti launches strictly when the user is on the Main Home screen.
      if (channel.rank < channel.lastSeenRank) {
        setPendingCelebrationRank(channel.rank);
        return;
      }

      // If rank dropped, silently acknowledge so future promotions re-trigger cleanly.
      try {
        const res = await fetch('/api/channels/ack-rank', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.channel) {
            setActiveChannel(data.channel);
          }
        }
      } catch {
        // Ignore transient ack error
      }
    },
    [authToken]
  );

  // Fire rank promotion confetti strictly when viewing Main Home screen
  useEffect(() => {
    if (
      pendingCelebrationRank === null ||
      !ready ||
      !authToken ||
      !activeChannel ||
      !profile.hasCompletedOnboarding ||
      Boolean(visitorView && !visitorView.canEdit) ||
      activeSection !== 'home'
    ) {
      return;
    }

    setCelebrationRank(pendingCelebrationRank);
    setPendingCelebrationRank(null);

    void fetch('/api/channels/ack-rank', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.channel) {
          setActiveChannel(data.channel);
        }
      })
      .catch(() => {
        // Ignore silent ack error
      });
  }, [
    pendingCelebrationRank,
    ready,
    authToken,
    activeChannel,
    profile.hasCompletedOnboarding,
    visitorView,
    activeSection,
  ]);

  const refreshPublicChannels = useCallback(async () => {
    try {
      const res = await fetch('/api/channels/public');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.channels)) {
        const list = data.channels as PublicChannelAccount[];
        setPublicChannels(list);
        if (activeChannel) {
          const updatedSelf = list.find((c) => c.id === activeChannel.id);
          if (updatedSelf) {
            setActiveChannel((prev) =>
              prev ? { ...updatedSelf, inviteCode: prev.inviteCode } : updatedSelf
            );
            void evaluateRankTransition(updatedSelf);
          } else {
            // Channel removed (e.g. reached 3 reports)
            handleLockChannel();
          }
        }
      }
    } catch {
      // Ignore refresh failure
    }
  }, [activeChannel, evaluateRankTransition, handleLockChannel]);

  const refreshMyInvites = useCallback(async () => {
    if (!authToken) return;
    try {
      const res = await fetch('/api/invites/mine', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.invites)) {
        setInvites(data.invites);
      }
    } catch {
      // Ignore invite poll error
    }
  }, [authToken]);

  // Restore authenticated session automatically across reloads
  useEffect(() => {
    const saved = getSavedSessionToken();
    if (!saved) {
      setRestoringSession(false);
      return;
    }
    let cancelled = false;
    fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${saved}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Expired session');
        const data = await res.json();
        if (!cancelled && data?.channel) {
          configureCloudMediaSync(saved, data.channel.id);
          setAuthToken(saved);
          setActiveChannel(data.channel);
          void evaluateRankTransition(data.channel, saved);
        } else if (!cancelled) {
          saveSessionToken(null);
          setAuthToken(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          saveSessionToken(null);
          setAuthToken(null);
        }
      })
      .finally(() => {
        if (!cancelled) setRestoringSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep cloud media sync pointed at the active/visited channel
  useEffect(() => {
    const targetId = visitorView ? visitorView.channel.id : activeChannel?.id ?? null;
    configureCloudMediaSync(authToken, targetId);
  }, [authToken, activeChannel?.id, visitorView]);

  // Load channel-scoped data + check server backup snapshot whenever activeChannel changes
  useEffect(() => {
    if (!activeChannel || !authToken) {
      setReady(false);
      return;
    }

    let active = true;
    setReady(false);
    configureCloudMediaSync(authToken, activeChannel.id);

    const serverBackupPromise = fetch('/api/channels/my-snapshot', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => (data?.snapshot ? data.snapshot : null))
      .catch(() => null);

    Promise.all([loadChannelData(activeChannel.id), serverBackupPromise]).then(
      ([localSnap, serverSnap]) => {
        if (!active) return;

        let chosenSnap = localSnap;
        const serverUpdatedAt =
          typeof serverSnap?.updatedAt === 'number' ? serverSnap.updatedAt : 0;
        const localUpdatedAt = localSnap.updatedAt ?? 0;
        const localIsEmpty =
          localSnap.posts.length === 0 &&
          localSnap.aiPages.length === 0 &&
          !localSnap.profile.hasCompletedOnboarding;
        const serverHasContent =
          (Array.isArray(serverSnap?.posts) && serverSnap.posts.length > 0) ||
          (Array.isArray(serverSnap?.aiPages) && serverSnap.aiPages.length > 0) ||
          Boolean(serverSnap?.profile?.hasCompletedOnboarding);

        if (
          serverSnap &&
          ((serverUpdatedAt > localUpdatedAt && serverHasContent) ||
            (localIsEmpty && serverHasContent))
        ) {
          chosenSnap = {
            profile: { ...DEFAULT_PROFILE, ...(serverSnap.profile ?? {}) },
            collections:
              Array.isArray(serverSnap.collections) && serverSnap.collections.length > 0
                ? serverSnap.collections
                : localSnap.collections,
            posts: Array.isArray(serverSnap.posts) ? serverSnap.posts : localSnap.posts,
            enabledApps: Array.isArray(serverSnap.enabledApps)
              ? serverSnap.enabledApps
              : localSnap.enabledApps,
            aiPages: Array.isArray(serverSnap.aiPages)
              ? serverSnap.aiPages
              : localSnap.aiPages,
            miniAppState:
              serverSnap.miniAppState && typeof serverSnap.miniAppState === 'object'
                ? serverSnap.miniAppState
                : localSnap.miniAppState,
            updatedAt: serverUpdatedAt || Date.now(),
          };
          void saveFullChannelData(activeChannel.id, chosenSnap);
        }

        const resolvedProfile: ChannelProfile = {
          ...chosenSnap.profile,
          userName: chosenSnap.profile.userName || activeChannel.userName,
          displayName:
            chosenSnap.profile.displayName !== 'My Channel'
              ? chosenSnap.profile.displayName
              : activeChannel.channelName || 'My Channel',
          handle:
            chosenSnap.profile.handle !== '@my_channel'
              ? chosenSnap.profile.handle
              : `@${activeChannel.username}`,
          status: chosenSnap.profile.status ?? activeChannel.status,
        };

        setProfile(resolvedProfile);
        setCollections(chosenSnap.collections);
        setPosts(chosenSnap.posts);
        setEnabledApps(chosenSnap.enabledApps);
        setAiPages(chosenSnap.aiPages);
        setMiniAppState(chosenSnap.miniAppState);
        setActiveSection('home');
        setReady(true);
      }
    );

    return () => {
      active = false;
    };
  }, [activeChannel?.id, authToken]);

  // Poll invites periodically while logged in
  useEffect(() => {
    if (!authToken || !activeChannel) return;
    void refreshMyInvites();
    const id = window.setInterval(() => {
      void refreshMyInvites();
    }, 20000);
    return () => window.clearInterval(id);
  }, [authToken, activeChannel?.id, refreshMyInvites]);

  const handleVisitChannel = useCallback(
    async (channelId: string, inviteCode?: string) => {
      if (!authToken) return;
      const query = inviteCode ? `?invite=${encodeURIComponent(inviteCode)}` : '';
      const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}/view${query}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not open this channel.');
      }
      setVisitorView({
        channel: data.channel,
        canEdit: Boolean(data.canEdit),
        snapshot: data.snapshot ?? null,
      });
      setLightboxPostId(null);
      setEditingPost(null);
      setActiveSection('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [authToken]
  );

  const handleJoinByInviteCode = useCallback(
    async (code: string) => {
      if (!authToken) return;
      const res = await fetch('/api/channels/join-invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ inviteCode: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Invalid or expired invite code.');
      }
      await handleVisitChannel(data.channelId, code.trim());
    },
    [authToken, handleVisitChannel]
  );

  // Auto-open pending ?invite= link right after authentication completes
  useEffect(() => {
    if (!ready || !authToken || !activeChannel || !pendingInviteCode) return;
    if (autoRedeemedCodeRef.current === pendingInviteCode) return;
    autoRedeemedCodeRef.current = pendingInviteCode;
    const code = pendingInviteCode;
    setPendingInviteCode(null);
    if (window.location.search.includes('invite=')) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    void handleJoinByInviteCode(code).catch(() => {
      // Ignore invalid link
    });
  }, [ready, authToken, activeChannel, pendingInviteCode, handleJoinByInviteCode]);

  // Sync creator statistics, status, avatar & visibility to server leaderboard
  useEffect(() => {
    if (!ready || !activeChannel || !authToken) return;

    const timer = window.setTimeout(async () => {
      try {
        const compactAvatar = await shrinkAvatarForSync(profile.avatarDataUrl);
        const statsPayload = {
          postsCount: posts.length,
          videosCount: posts.filter((p) => p.mediaType === 'video').length,
          aiPagesCount: aiPages.length,
          memoriesCount: posts.filter((p) => p.isMemory).length,
          likesReceived: posts.reduce((sum, p) => sum + p.likesCount + (p.liked ? 1 : 0), 0),
          themeEditsCount: profile.themeEditsCount ?? 0,
          userName: profile.userName || activeChannel.userName,
          channelName: profile.displayName || activeChannel.channelName,
          avatarDataUrl: compactAvatar,
          visibility: activeChannel.visibility,
          status: profile.status ?? activeChannel.status,
        };
        const res = await fetch('/api/channels/sync-stats', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(statsPayload),
        });
        if (res.status === 401 || res.status === 404) {
          handleLockChannel();
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data?.channel) {
            setActiveChannel(data.channel);
            void evaluateRankTransition(data.channel);
          }
          if (Array.isArray(data?.channels)) setPublicChannels(data.channels);
        }
      } catch {
        // Ignore silent stat sync error
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [
    ready,
    authToken,
    activeChannel?.id,
    activeChannel?.visibility,
    posts,
    aiPages.length,
    profile.themeEditsCount,
    profile.avatarDataUrl,
    profile.displayName,
    profile.userName,
    profile.status,
    evaluateRankTransition,
    handleLockChannel,
  ]);

  // Sync full channel workspace snapshot to server (persists data + read-only visitor showcase)
  useEffect(() => {
    if (!ready || !activeChannel || !authToken) return;

    const timer = window.setTimeout(async () => {
      try {
        const compactBlocks = (blks: AiPageBlock[]): AiPageBlock[] =>
          blks.map((b) => ({
            ...b,
            items: b.items?.map((it) => ({
              ...it,
              imageDataUrl:
                it.imageDataUrl && it.imageDataUrl.length > 1_200_000
                  ? undefined
                  : it.imageDataUrl,
            })),
          }));

        const compactAiPages = aiPages.map((pg) => ({
          ...pg,
          blocks: compactBlocks(pg.blocks),
          screens: pg.screens?.map((scr) => ({
            ...scr,
            blocks: compactBlocks(scr.blocks),
          })),
        }));

        const res = await fetch('/api/channels/snapshot', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            profile,
            collections,
            posts,
            enabledApps,
            aiPages: compactAiPages,
            miniAppState,
            updatedAt: Date.now(),
          }),
        });
        if (res.status === 401 || res.status === 404) {
          handleLockChannel();
        }
      } catch {
        // Ignore snapshot sync failure
      }
    }, 800);

    return () => window.clearTimeout(timer);
  }, [
    ready,
    activeChannel?.id,
    authToken,
    profile,
    collections,
    posts,
    enabledApps,
    aiPages,
    miniAppState,
    handleLockChannel,
  ]);

  // Apply custom palette + warm oat rail CSS vars dynamically
  useEffect(() => {
    const root = document.documentElement;
    const p = activeChannel ? profile.customPalette : null;
    if (p) {
      root.style.setProperty('--bg-canvas', p.bgCanvas);
      root.style.setProperty('--bg-surface', p.bgSurface);
      root.style.setProperty('--bg-soft', p.bgSoft);
      root.style.setProperty('--border-warm', p.borderWarm);
      root.style.setProperty('--ink-primary', p.inkPrimary);
      root.style.setProperty('--ink-secondary', p.inkSecondary);
      root.style.setProperty('--accent-cocoa', p.accent);
      root.style.setProperty('--accent-cocoa-hover', p.accentHover);
      const isDark = p.bgCanvas.toLowerCase().startsWith('#1');
      root.style.setProperty('--bg-rail', isDark ? '#201A17' : p.themeName === 'Warm Oat Dashboard' ? '#A5937C' : p.accent);
      root.style.setProperty('--bg-rail-ink', '#FAF6F0');
    } else {
      root.style.setProperty('--bg-canvas', '#F2EFE9');
      root.style.setProperty('--bg-surface', '#FFFFFF');
      root.style.setProperty('--bg-soft', '#EAE4DA');
      root.style.setProperty('--bg-rail', '#A5937C');
      root.style.setProperty('--bg-rail-ink', '#FAF6F0');
      root.style.setProperty('--border-warm', '#E2DACD');
      root.style.setProperty('--ink-primary', '#332419');
      root.style.setProperty('--ink-secondary', '#756556');
      root.style.setProperty('--accent-cocoa', '#7E6650');
      root.style.setProperty('--accent-cocoa-hover', '#67523F');
    }
  }, [activeChannel, profile.customPalette]);

  const lang = profile.uiLanguage ?? 'ar';

  const updateProfile = (next: ChannelProfile) => {
    setProfile(next);
    if (activeChannel) void saveProfile(activeChannel.id, next);
  };

  const updateCollections = (next: ChannelCollection[]) => {
    setCollections(next);
    if (activeChannel) void saveCollections(activeChannel.id, next);
  };

  const updatePosts = (next: ChannelPost[]) => {
    setPosts(next);
    if (activeChannel) void savePosts(activeChannel.id, next);
  };

  const updateEnabledApps = (next: BuiltInAppId[]) => {
    setEnabledApps(next);
    if (activeChannel) void saveEnabledApps(activeChannel.id, next);
  };

  const updateAiPages = useCallback(
    (nextOrUpdater: AiCustomPage[] | ((prev: AiCustomPage[]) => AiCustomPage[])) => {
      setAiPages((prev) => {
        const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
        if (activeChannelIdRef.current) {
          void saveAiPages(activeChannelIdRef.current, next);
        }
        return next;
      });
    },
    []
  );

  const updateSingleMiniAppState = (appId: BuiltInAppId, nextAppState: Record<string, unknown>) => {
    const merged = { ...miniAppState, [appId]: nextAppState };
    setMiniAppState(merged);
    if (activeChannel) void saveMiniAppState(activeChannel.id, merged);
  };

  const handleChangeVisibility = async (nextVisibility: ChannelVisibility) => {
    if (!activeChannel || !authToken) return;
    const optimistic = { ...activeChannel, visibility: nextVisibility };
    setActiveChannel(optimistic);
    try {
      const compactAvatar = await shrinkAvatarForSync(profile.avatarDataUrl);
      const res = await fetch('/api/channels/sync-stats', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          postsCount: posts.length,
          videosCount: posts.filter((p) => p.mediaType === 'video').length,
          aiPagesCount: aiPages.length,
          memoriesCount: posts.filter((p) => p.isMemory).length,
          likesReceived: posts.reduce((sum, p) => sum + p.likesCount + (p.liked ? 1 : 0), 0),
          themeEditsCount: profile.themeEditsCount ?? 0,
          visibility: nextVisibility,
          status: profile.status ?? activeChannel.status,
          avatarDataUrl: compactAvatar,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.channel) setActiveChannel(data.channel);
        if (Array.isArray(data?.channels)) setPublicChannels(data.channels);
      }
    } catch {
      // Ignore error
    }
  };

  const handleUpdateStatus = (nextStatus: UserStatusInfo) => {
    const merged: UserStatusInfo = {
      ...nextStatus,
      mediaType: nextStatus.mediaType ?? profile.status?.mediaType,
      mediaUrl: nextStatus.mediaUrl !== undefined ? nextStatus.mediaUrl : profile.status?.mediaUrl,
      items: nextStatus.items ?? profile.status?.items,
      expiresAt: nextStatus.expiresAt ?? profile.status?.expiresAt,
    };
    updateProfile({ ...profile, status: merged });
    if (activeChannel) {
      setActiveChannel({ ...activeChannel, status: merged });
    }
  };

  const handleUploadStatusFiles = async (files: File[]) => {
    if (!authToken || !activeChannel || files.length === 0) return;

    let latestStatus: UserStatusInfo | null = null;
    let latestChannel: PublicChannelAccount | null = null;
    let latestChannelsList: PublicChannelAccount[] | null = null;

    for (const file of files) {
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
        throw new Error(
          lang === 'ar'
            ? 'يرجى اختيار صور أو فيديوهات قصيرة فقط للحالة.'
            : 'Please choose image or short video files only.'
        );
      }
      if (file.size > 24 * 1024 * 1024) {
        throw new Error(
          lang === 'ar'
            ? 'الحد الأقصى لحجم كل صورة أو فيديو في الحالة هو 24 ميجابايت.'
            : 'Each status photo or video must be 24 MB or smaller.'
        );
      }

      const res = await fetch('/api/channels/status-media', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': file.type,
        },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not upload status media.');
      }

      if (data?.status) latestStatus = data.status as UserStatusInfo;
      if (data?.channel) latestChannel = data.channel as PublicChannelAccount;
      if (Array.isArray(data?.channels)) latestChannelsList = data.channels as PublicChannelAccount[];
    }

    if (latestStatus) {
      const updatedProfile = { ...profile, status: latestStatus };
      updateProfile(updatedProfile);
      setStatusViewerTarget((prev) =>
        prev && prev.isOwner ? { ...prev, status: latestStatus! } : prev
      );
    }
    if (latestChannel) {
      setActiveChannel((prev) =>
        prev ? { ...latestChannel!, inviteCode: prev.inviteCode } : latestChannel
      );
    }
    if (latestChannelsList) {
      setPublicChannels(latestChannelsList);
    }
  };

  const handleRemoveStatusMedia = async (itemId?: string) => {
    if (!authToken || !activeChannel) return;
    const endpoint = itemId
      ? `/api/channels/status-media/${encodeURIComponent(itemId)}`
      : '/api/channels/status-media';
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Could not remove status media.');
    }
    const nextStatus = (data?.status ?? {
      ...(profile.status ?? activeChannel.status),
      mediaType: undefined,
      mediaUrl: null,
      items: [],
    }) as UserStatusInfo;

    updateProfile({ ...profile, status: nextStatus });
    if (data?.channel) {
      setActiveChannel((prev) =>
        prev ? { ...data.channel, inviteCode: prev.inviteCode } : data.channel
      );
    }
    if (Array.isArray(data?.channels)) {
      setPublicChannels(data.channels);
    }
    setStatusViewerTarget((prev) =>
      prev && prev.isOwner ? { ...prev, status: nextStatus } : prev
    );
  };

  const handleSendInvite = async (targetChannelId: string) => {
    if (!authToken) return;
    const res = await fetch('/api/channels/invite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ targetChannelId }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Could not send invite.');
    }
    if (data?.inviteCode && activeChannel) {
      setActiveChannel({ ...activeChannel, inviteCode: data.inviteCode });
    }
  };

  const handleRotateInviteCode = async () => {
    if (!authToken || !activeChannel) return;
    const res = await fetch('/api/channels/rotate-invite', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.inviteCode) {
        setActiveChannel({ ...activeChannel, inviteCode: data.inviteCode });
      }
    }
  };

  const handleDismissInvite = async (inviteId: string) => {
    setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
    if (!authToken) return;
    try {
      await fetch(`/api/invites/${encodeURIComponent(inviteId)}/dismiss`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch {
      // Ignore dismiss failure
    }
  };

  const handleAcceptInvite = (invite: ChannelInviteNotification) => {
    void handleVisitChannel(invite.fromChannelId, invite.inviteCode);
  };

  const handleReportChannel = async (
    channelId: string
  ): Promise<{ deleted: boolean; reportsCount: number } | void> => {
    if (!authToken) return;
    const res = await fetch(`/api/channels/${encodeURIComponent(channelId)}/report`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Could not submit report.');
    }
    if (Array.isArray(data?.channels)) {
      setPublicChannels(data.channels);
    }
    if (visitorView && visitorView.channel.id === channelId) {
      if (data.deleted) {
        setVisitorView(null);
        setActiveSection('leaderboard');
      } else {
        const refreshed = Array.isArray(data?.channels)
          ? (data.channels as PublicChannelAccount[]).find((c) => c.id === channelId)
          : undefined;
        setVisitorView({
          ...visitorView,
          channel: refreshed ?? {
            ...visitorView.channel,
            reportsCount: data.reportsCount,
            reportedByChannelIds: [
              ...(visitorView.channel.reportedByChannelIds ?? []),
              activeChannel?.id ?? '',
            ].filter(Boolean),
          },
        });
      }
    }
    return { deleted: Boolean(data.deleted), reportsCount: Number(data.reportsCount || 0) };
  };

  const handleToggleApp = (appId: BuiltInAppId) => {
    if (enabledApps.includes(appId)) {
      const next = enabledApps.filter((id) => id !== appId);
      updateEnabledApps(next);
      if (activeSection === appId) {
        setActiveSection('pages-library');
      }
    } else {
      updateEnabledApps([...enabledApps, appId]);
    }
  };

  const handleToggleLike = (id: string) => {
    if (visitorView && !visitorView.canEdit) return;
    const next = posts.map((p) => {
      if (p.id !== id) return p;
      const liked = !p.liked;
      return {
        ...p,
        liked,
        likesCount: Math.max(0, p.likesCount + (liked ? 1 : -1)),
      };
    });
    updatePosts(next);
  };

  const handleToggleMemory = (id: string) => {
    if (visitorView && !visitorView.canEdit) return;
    const next = posts.map((p) => {
      if (p.id !== id) return p;
      const nextMemory = !p.isMemory;
      return {
        ...p,
        isMemory: nextMemory,
        memoryDate: nextMemory
          ? p.memoryDate || new Date(p.createdAt).toISOString().slice(0, 10)
          : p.memoryDate,
      };
    });
    updatePosts(next);
  };

  const handleUpdateSinglePost = (updated: ChannelPost) => {
    if (visitorView && !visitorView.canEdit) return;
    updatePosts(posts.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleQuickReplaceImage = (postId: string, newImageDataUrl: string) => {
    if (visitorView && !visitorView.canEdit) return;
    const next = posts.map((p) => {
      if (p.id !== postId) return p;
      const nextGallery =
        p.galleryDataUrls && p.galleryDataUrls.length > 0
          ? [newImageDataUrl, ...p.galleryDataUrls.slice(1)]
          : undefined;
      return {
        ...p,
        imageDataUrl: newImageDataUrl,
        hasCustomCover: p.mediaType === 'video' ? Boolean(newImageDataUrl) : p.hasCustomCover,
        galleryDataUrls: nextGallery,
      };
    });
    updatePosts(next);
  };

  const handleQuickUpdateAvatar = (dataUrl: string) => {
    if (visitorView && !visitorView.canEdit) return;
    updateProfile({ ...profile, avatarDataUrl: dataUrl, isCustomized: true });
  };

  const handleQuickUpdateBanner = (dataUrl: string) => {
    if (visitorView && !visitorView.canEdit) return;
    updateProfile({ ...profile, bannerDataUrl: dataUrl, isCustomized: true });
  };

  const handleUpdateFolderCover = (folderId: string, coverDataUrl: string) => {
    if (visitorView && !visitorView.canEdit) return;
    updateCollections(
      collections.map((c) => (c.id === folderId ? { ...c, coverDataUrl } : c))
    );
  };

  const handleDeletePost = (id: string) => {
    if (visitorView && !visitorView.canEdit) return;
    const target = posts.find((p) => p.id === id);
    if (target?.videoBlobKey) {
      void deleteVideoBlob(target.videoBlobKey);
    }
    updatePosts(posts.filter((p) => p.id !== id));
  };

  const handleCreateCollection = (name: string, description = ''): ChannelCollection => {
    const created: ChannelCollection = {
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      description,
      coverDataUrl: null,
      createdAt: Date.now(),
    };
    updateCollections([...collections, created]);
    return created;
  };

  const handleDeleteCollection = (id: string) => {
    const remaining = collections.filter((c) => c.id !== id);
    if (remaining.length === 0) return;
    const fallbackId = remaining[0].id;
    updateCollections(remaining);
    updatePosts(posts.map((p) => (p.collectionId === id ? { ...p, collectionId: fallbackId } : p)));
  };

  const handleSaveStudioPosts = (newPosts: ChannelPost[], updatedPost?: ChannelPost) => {
    if (updatedPost) {
      updatePosts(posts.map((p) => (p.id === updatedPost.id ? updatedPost : p)));
      setEditingPost(null);
      return;
    }
    updatePosts([...newPosts, ...posts]);
  };

  const handleLoadSamples = () => {
    const samples = createSamplePosts();
    updatePosts([...samples, ...posts]);
  };

  const handleEditPost = (post: ChannelPost) => {
    if (visitorView && !visitorView.canEdit) return;
    setEditingPost(post);
    setActiveSection('studio');
  };

  const handleNavigate = (section: NavSection) => {
    if (visitorView && !visitorView.canEdit) {
      if (section === 'home' || section === 'memories' || section.startsWith('ai-page:')) {
        setActiveSection(section);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    if (section !== 'studio') {
      setEditingPost(null);
    }
    setActiveSection(section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const hydrateAiImagesForPage = async (
    draftPage: AiCustomPage
  ): Promise<{ page: AiCustomPage; imageNotice: string | null }> => {
    let capturedImageNotice: string | null = null;

    const requestImage = async (
      prompt: string,
      aspectRatio: '16:9' | '4:3'
    ): Promise<string | undefined> => {
      try {
        const imgRes = await fetch('/api/ai/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, aspectRatio }),
        });
        const imgData = await imgRes.json().catch(() => ({}));
        if (!imgRes.ok) {
          if (!capturedImageNotice && typeof imgData?.error === 'string') {
            capturedImageNotice = imgData.error;
          }
          return undefined;
        }
        return typeof imgData?.imageDataUrl === 'string' ? imgData.imageDataUrl : undefined;
      } catch {
        return undefined;
      }
    };

    const jobs: Promise<void>[] = [];
    let generatedTotal = 0;

    let heroUrl = draftPage.hero.bannerImageDataUrl;
    if (!heroUrl && draftPage.hero.imagePrompt) {
      generatedTotal += 1;
      const p = draftPage.hero.imagePrompt;
      jobs.push(
        requestImage(p, '16:9').then((url) => {
          if (url) heroUrl = url;
        })
      );
    }

    const cloneBlocks = (blks: AiPageBlock[]): AiPageBlock[] =>
      blks.map((b) => ({
        ...b,
        items: b.items ? b.items.map((it) => ({ ...it })) : undefined,
      }));

    const blocksCopy = cloneBlocks(draftPage.blocks);
    for (const blk of blocksCopy) {
      if ((blk.kind === 'visual-gallery' || blk.kind === 'cards-grid') && blk.items) {
        for (const item of blk.items) {
          if (!item.imageDataUrl && item.imagePrompt && generatedTotal < 4) {
            generatedTotal += 1;
            const targetItem = item;
            jobs.push(
              requestImage(targetItem.imagePrompt!, '4:3').then((url) => {
                if (url) targetItem.imageDataUrl = url;
              })
            );
          }
        }
      }
    }

    const screensCopy: AiAppScreen[] | undefined = draftPage.screens?.map((scr) => ({
      ...scr,
      hero: scr.hero ? { ...scr.hero } : undefined,
      blocks: cloneBlocks(scr.blocks),
    }));

    if (screensCopy) {
      for (const scr of screensCopy) {
        if (scr.hero && !scr.hero.bannerImageDataUrl && scr.hero.imagePrompt && generatedTotal < 5) {
          generatedTotal += 1;
          const targetHero = scr.hero;
          jobs.push(
            requestImage(targetHero.imagePrompt!, '16:9').then((url) => {
              if (url) targetHero.bannerImageDataUrl = url;
            })
          );
        }
        for (const blk of scr.blocks) {
          if ((blk.kind === 'visual-gallery' || blk.kind === 'cards-grid') && blk.items) {
            for (const item of blk.items) {
              if (!item.imageDataUrl && item.imagePrompt && generatedTotal < 5) {
                generatedTotal += 1;
                const targetItem = item;
                jobs.push(
                  requestImage(targetItem.imagePrompt!, '4:3').then((url) => {
                    if (url) targetItem.imageDataUrl = url;
                  })
                );
              }
            }
          }
        }
      }
    }

    if (jobs.length > 0) {
      await Promise.all(jobs);
    }

    return {
      page: {
        ...draftPage,
        hero: { ...draftPage.hero, bannerImageDataUrl: heroUrl },
        blocks: blocksCopy,
        screens: screensCopy,
      },
      imageNotice: capturedImageNotice,
    };
  };

  const injectExactAttachmentsIntoPage = (
    draftPage: AiCustomPage,
    attachments: AiAttachment[]
  ): AiCustomPage => {
    if (attachments.length === 0) return draftPage;

    const byId = new Map(attachments.map((a) => [a.id, a]));
    const placedIds = new Set<string>();
    const isAr = lang === 'ar';

    const enrichHero = (hero?: AiCustomPage['hero']): AiCustomPage['hero'] | undefined => {
      if (!hero) return hero;
      const rawHero = hero as AiCustomPage['hero'] & { sourceAttachmentId?: string };
      const att = rawHero.sourceAttachmentId ? byId.get(rawHero.sourceAttachmentId) : undefined;
      const next = { ...hero };
      delete (next as { sourceAttachmentId?: string }).sourceAttachmentId;
      if (att) {
        placedIds.add(att.id);
        if (att.exactDataUrl || att.previewUrl) {
          next.bannerImageDataUrl = att.exactDataUrl || att.previewUrl;
        }
      }
      return next;
    };

    const enrichBlocks = (blks: AiPageBlock[]): AiPageBlock[] =>
      blks.map((blk) => ({
        ...blk,
        items: blk.items?.map((it) => {
          const rawItem = it as AiBlockItem & { sourceAttachmentId?: string };
          const att = rawItem.sourceAttachmentId ? byId.get(rawItem.sourceAttachmentId) : undefined;
          const nextItem: AiBlockItem = { ...it };
          delete (nextItem as { sourceAttachmentId?: string }).sourceAttachmentId;
          if (att) {
            placedIds.add(att.id);
            const isImg = att.mimeType.startsWith('image/');
            nextItem.blobKey = att.blobKey || nextItem.blobKey;
            nextItem.fileName = att.name;
            nextItem.fileSize = att.fileSize;
            nextItem.mimeType = att.mimeType;
            nextItem.preserveOriginal = true;
            if (isImg) {
              nextItem.imageDataUrl = att.exactDataUrl || att.previewUrl || nextItem.imageDataUrl;
            } else {
              if (att.posterDataUrl) nextItem.posterDataUrl = att.posterDataUrl;
              if (att.exactDataUrl) nextItem.imageDataUrl = att.exactDataUrl;
            }
          }
          return nextItem;
        }),
      }));

    let enrichedHero = enrichHero(draftPage.hero) ?? draftPage.hero;
    let enrichedBlocks = enrichBlocks(draftPage.blocks);
    let enrichedScreens = draftPage.screens?.map((scr) => ({
      ...scr,
      hero: enrichHero(scr.hero),
      blocks: enrichBlocks(scr.blocks),
    }));

    const unplaced = attachments.filter((a) => !placedIds.has(a.id));
    if (unplaced.length === 0) {
      return {
        ...draftPage,
        hero: enrichedHero,
        blocks: enrichedBlocks,
        screens: enrichedScreens,
      };
    }

    const toBlockItem = (att: AiAttachment, idx: number): AiBlockItem => {
      const isImg = att.mimeType.startsWith('image/');
      return {
        id: `att-exact-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        label: att.name.replace(/\.[^.]+$/, '') || att.name,
        sublabel: att.fileSize ? `${(att.fileSize / 1024).toFixed(att.fileSize >= 1024 * 1024 ? 0 : 1)} ${att.fileSize >= 1024 * 1024 ? 'KB' : 'KB'}` : att.mimeType,
        tag: isAr ? 'مرفقك كما هو' : 'Your Exact File',
        imageDataUrl: isImg ? att.exactDataUrl || att.previewUrl : att.posterDataUrl,
        posterDataUrl: att.posterDataUrl,
        blobKey: att.blobKey,
        fileName: att.name,
        fileSize: att.fileSize,
        mimeType: att.mimeType,
        preserveOriginal: true,
      };
    };

    const unplacedImages = unplaced.filter((a) => a.mimeType.startsWith('image/'));
    const unplacedOther = unplaced.filter((a) => !a.mimeType.startsWith('image/'));

    const injectIntoBlockList = (blks: AiPageBlock[]): AiPageBlock[] => {
      const next = blks.map((b) => ({
        ...b,
        items: b.items ? [...b.items] : undefined,
      }));

      if (unplacedImages.length > 0) {
        const imageItems = unplacedImages.map((a, idx) => toBlockItem(a, idx));
        const galleryIdx = next.findIndex((b) => b.kind === 'visual-gallery');
        if (galleryIdx >= 0) {
          const existing = next[galleryIdx].items ?? [];
          const kept = existing.filter((x) => Boolean(x.imageDataUrl || x.blobKey));
          next[galleryIdx] = {
            ...next[galleryIdx],
            items: [...imageItems, ...kept],
          };
        } else {
          next.unshift({
            id: `blk-att-img-${Date.now()}`,
            kind: 'visual-gallery',
            title: isAr ? 'الصور المرفقة كما هي' : 'Your Attached Photos',
            items: imageItems,
          });
        }
      }

      if (unplacedOther.length > 0) {
        const fileItems = unplacedOther.map((a, idx) => toBlockItem(a, idx));
        const filesIdx = next.findIndex((b) => b.kind === 'files-showcase');
        if (filesIdx >= 0) {
          next[filesIdx] = {
            ...next[filesIdx],
            items: [...fileItems, ...(next[filesIdx].items ?? [])],
          };
        } else {
          next.unshift({
            id: `blk-att-files-${Date.now()}`,
            kind: 'files-showcase',
            title: isAr ? 'الفيديوهات والملفات المرفقة كما هي' : 'Your Attached Videos & Files',
            items: fileItems,
          });
        }
      }

      return next;
    };

    if (!enrichedHero.bannerImageDataUrl && unplacedImages[0]) {
      enrichedHero = {
        ...enrichedHero,
        bannerImageDataUrl: unplacedImages[0].exactDataUrl || unplacedImages[0].previewUrl,
      };
    }

    enrichedBlocks = injectIntoBlockList(enrichedBlocks);
    if (enrichedScreens && enrichedScreens.length > 0) {
      const targetIdx =
        enrichedScreens.length > 1 && enrichedScreens[0].isWelcomeScreen ? 1 : 0;
      enrichedScreens = enrichedScreens.map((scr, idx) => {
        if (idx === targetIdx) {
          return {
            ...scr,
            blocks: injectIntoBlockList(scr.blocks),
          };
        }
        if (idx === 0 && scr.isWelcomeScreen && unplacedImages[0] && !scr.hero?.bannerImageDataUrl) {
          return {
            ...scr,
            hero: scr.hero
              ? {
                  ...scr.hero,
                  bannerImageDataUrl:
                    unplacedImages[0].exactDataUrl || unplacedImages[0].previewUrl,
                }
              : undefined,
          };
        }
        return scr;
      });
    }

    return {
      ...draftPage,
      hero: enrichedHero,
      blocks: enrichedBlocks,
      screens: enrichedScreens,
    };
  };

  const resolveAssetTokensInHtml = (html: string, attachments: AiAttachment[]): string => {
    if (!html || attachments.length === 0) return html;
    return html.replace(/\{\{ASSET_(\d+)\}\}/g, (match, indexStr) => {
      const idx = Number(indexStr);
      const att = attachments[idx];
      if (!att) return match;
      return att.exactDataUrl || att.previewUrl || match;
    });
  };

  const compactExistingHtmlForAi = (html: string) => {
    const existingAssets: string[] = [];
    const compactHtml = html.replace(
      /data:(?:image|video|audio)\/[^;\s]+;base64,[A-Za-z0-9+/=_-]+/g,
      (dataUrl) => {
        const token = `{{EXISTING_ASSET_${existingAssets.length}}}`;
        existingAssets.push(dataUrl);
        return token;
      }
    );
    return { compactHtml, existingAssets };
  };

  const restoreExistingHtmlAssets = (html: string, existingAssets: string[]) =>
    html.replace(/\{\{EXISTING_ASSET_(\d+)\}\}/g, (match, indexStr) => {
      const asset = existingAssets[Number(indexStr)];
      return asset || match;
    });

  const handleCreateAiPage = (
    prompt: string,
    styleHint: string,
    attachments: AiAttachment[] = [],
    autoGenerateImages = true
  ) => {
    const originChannelId = activeChannel?.id ?? '';
    const jobId = `job-create-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const jobLabel =
      prompt.trim().slice(0, 44) ||
      (lang === 'ar' ? 'تصميم تطبيق جديد' : 'Building Custom App');

    setAiJobs((prev) => [
      {
        id: jobId,
        kind: 'create',
        label: jobLabel,
        channelId: originChannelId,
        status: 'running',
        createdAt: Date.now(),
      },
      ...prev.slice(0, 5),
    ]);

    const sendableAttachments = attachments.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      base64Data: a.base64Data,
      textContent: a.textContent,
      fileSize: a.fileSize,
      durationSeconds: a.durationSeconds,
      frames: a.frames?.map((f) => ({
        timeLabel: f.timeLabel,
        base64Data: f.base64Data,
      })),
    }));

    void (async () => {
      try {
        const res = await fetch('/api/ai/design-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            styleHint,
            attachments: sendableAttachments,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Could not generate AI page.');
        }
        const design = data.design;
        let finalPage: AiCustomPage;

        if (typeof design?.generatedHtml === 'string' && design.generatedHtml.trim()) {
          finalPage = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            title: design.title,
            subtitle: design.subtitle,
            iconName: design.iconName || 'Sparkles',
            layoutStyle: design.layoutStyle || 'bento',
            promptUsed: prompt,
            createdAt: Date.now(),
            theme: design.theme,
            hero: design.hero,
            blocks: [],
            generatedHtml: resolveAssetTokensInHtml(design.generatedHtml, attachments),
          };
        } else {
          let newPage: AiCustomPage = injectExactAttachmentsIntoPage(
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              title: design.title,
              subtitle: design.subtitle,
              iconName: design.iconName,
              layoutStyle: design.layoutStyle,
              promptUsed: prompt,
              createdAt: Date.now(),
              theme: design.theme,
              hero: design.hero,
              blocks: design.blocks ?? [],
              screens: design.screens,
            },
            attachments
          );
          if (autoGenerateImages) {
            const hydrated = await hydrateAiImagesForPage(newPage);
            newPage = hydrated.page;
            if (hydrated.imageNotice) {
              setAiPageNotices((prev) => ({ ...prev, [newPage.id]: hydrated.imageNotice! }));
            }
          }
          finalPage = newPage;
        }

        if (activeChannelIdRef.current === originChannelId) {
          updateAiPages((prev) => [finalPage, ...prev]);
          if (activeSectionRef.current === 'ai-designer') {
            setActiveSection(`ai-page:${finalPage.id}`);
          }
        } else if (originChannelId) {
          const snap = await loadChannelData(originChannelId);
          await saveAiPages(originChannelId, [finalPage, ...snap.aiPages]);
        }

        setAiJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: 'completed',
                  targetPageId: finalPage.id,
                  label: finalPage.title || j.label,
                }
              : j
          )
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : lang === 'ar'
            ? 'تعذر إنشاء التطبيق بالذكاء الاصطناعي.'
            : 'Could not generate AI app.';
        setAiJobs((prev) =>
          prev.map((j) => (j.id === jobId ? { ...j, status: 'error', errorMessage: msg } : j))
        );
      }
    })();
  };

  const handleCreateManualPage = (
    title: string,
    description: string,
    template: ManualStarterTemplate,
    theme: AiPageTheme,
    includeWelcomeScreen: boolean,
    initialFileItems: AiBlockItem[] = []
  ) => {
    const screens = includeWelcomeScreen
      ? buildManualMultiScreens(title, description, template, lang, initialFileItems)
      : undefined;

    const newPage: AiCustomPage = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      subtitle: description || (lang === 'ar' ? 'تطبيق مخصص قابل للتعديل' : 'Editable custom app'),
      iconName: 'LayoutGrid',
      layoutStyle: 'bento',
      promptUsed: 'Manual custom app',
      createdAt: Date.now(),
      theme,
      hero: {
        heading: title,
        description:
          description ||
          (lang === 'ar'
            ? 'أضيفي صوركِ أو أقسامكِ أو ملفاتكِ الكبيرة كما هي بدون تغيير.'
            : 'Customize sections, add raw photos, or drop large files untouched.'),
        badgeText: lang === 'ar' ? 'تطبيقي الخاص' : 'My Custom App',
        illustrationType: 'cozy-desk',
      },
      blocks: buildManualTemplateBlocks(template, lang, initialFileItems),
      screens,
    };
    updateAiPages((prev) => [newPage, ...prev]);
    setActiveSection(`ai-page:${newPage.id}`);
  };

  const handleCreateHostedApp = async (file: File, customTitle?: string) => {
    if (!authToken) return;
    const hosted = await uploadHostedAppBundle(file, authToken);
    const cleanFilenameTitle =
      file.name.replace(/\.(zip|html|htm)$/i, '').replace(/[_-]+/g, ' ').trim() ||
      (lang === 'ar' ? 'تطبيق مباشر' : 'Live App');

    const title = customTitle?.trim() || cleanFilenameTitle;
    const newPage: AiCustomPage = {
      id: `hosted-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      subtitle: `${hosted.kind.toUpperCase()} · ${hosted.sourceName}`,
      iconName: 'LayoutGrid',
      layoutStyle: 'bento',
      promptUsed: `Hosted verbatim ${hosted.kind}: ${hosted.sourceName}`,
      createdAt: Date.now(),
      theme: {
        bgPage: '#F2EFE9',
        bgCard: '#FFFFFF',
        bgSoft: '#EAE4DA',
        accent: '#7E6650',
        accentText: '#FFFFFF',
        textPrimary: '#332419',
        textMuted: '#756556',
        border: '#E2DACD',
      },
      hero: {
        heading: title,
        description: hosted.sourceName,
        badgeText: hosted.kind.toUpperCase(),
        illustrationType: 'cozy-desk',
      },
      blocks: [],
      hostedApp: hosted,
    };

    updateAiPages((prev) => [newPage, ...prev]);
    setActiveSection(`ai-page:${newPage.id}`);
  };

  const handleReplaceHostedApp = async (pageId: string, file: File) => {
    if (!authToken) return;
    const existing = aiPages.find((p) => p.id === pageId);
    const hosted = await uploadHostedAppBundle(file, authToken);

    if (existing?.hostedApp?.appId) {
      void fetch(`/api/hosted-apps/${encodeURIComponent(existing.hostedApp.appId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }

    updateAiPages((prev) =>
      prev.map((p) =>
        p.id === pageId
          ? {
              ...p,
              subtitle: `${hosted.kind.toUpperCase()} · ${hosted.sourceName}`,
              hostedApp: hosted,
            }
          : p
      )
    );
  };

  const handleRedesignAiPage = (
    page: AiCustomPage,
    tweakPrompt: string,
    attachments: AiAttachment[] = []
  ) => {
    const originChannelId = activeChannel?.id ?? '';
    const jobId = `job-edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setAiJobs((prev) => [
      {
        id: jobId,
        kind: 'edit',
        label: page.title || tweakPrompt.slice(0, 40),
        channelId: originChannelId,
        targetPageId: page.id,
        status: 'running',
        createdAt: Date.now(),
      },
      ...prev.slice(0, 5),
    ]);

    const sendableAttachments = attachments.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      base64Data: a.base64Data,
      textContent: a.textContent,
      fileSize: a.fileSize,
      durationSeconds: a.durationSeconds,
      frames: a.frames?.map((f) => ({
        timeLabel: f.timeLabel,
        base64Data: f.base64Data,
      })),
    }));

    void (async () => {
      try {
        if (page.generatedHtml) {
          const existingHtmlForAi = compactExistingHtmlForAi(page.generatedHtml);
          const res = await fetch('/api/ai/design-page', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: tweakPrompt,
              existingHtml: existingHtmlForAi.compactHtml,
              attachments: sendableAttachments,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data?.error || 'Could not update AI app.');
          }
          const design = data.design;
          const candidateHtml =
            typeof design?.generatedHtml === 'string' && design.generatedHtml.trim()
              ? restoreExistingHtmlAssets(
                  resolveAssetTokensInHtml(design.generatedHtml, attachments),
                  existingHtmlForAi.existingAssets
                )
              : '';

          if (!candidateHtml || candidateHtml.length < 180) {
            throw new Error(
              lang === 'ar'
                ? 'أعاد التعديل صفحة فارغة، فتم الإبقاء على تطبيقكِ الأصلي سليماً دون تغيير.'
                : 'AI returned an empty update, so your original app was preserved.'
            );
          }

          const applyUpdate = (list: AiCustomPage[]) =>
            list.map((p) =>
              p.id === page.id
                ? {
                    ...p,
                    previousGeneratedHtml: p.generatedHtml,
                    title: p.title !== page.title ? p.title : design?.title || p.title,
                    subtitle: design?.subtitle || p.subtitle,
                    iconName: design?.iconName || p.iconName,
                    theme: design?.theme || p.theme,
                    hero: design?.hero || p.hero,
                    generatedHtml: candidateHtml,
                  }
                : p
            );

          if (activeChannelIdRef.current === originChannelId) {
            updateAiPages(applyUpdate);
          } else if (originChannelId) {
            const snap = await loadChannelData(originChannelId);
            await saveAiPages(originChannelId, applyUpdate(snap.aiPages));
          }

          setAiJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? { ...j, status: 'completed', label: design?.title || page.title }
                : j
            )
          );
          return;
        }

        const serializeBlocks = (blks: AiPageBlock[]) =>
          blks.map((b) => ({
            id: b.id,
            kind: b.kind,
            title: b.title,
            noteContent: b.noteContent,
            quoteText: b.quoteText,
            quoteAuthor: b.quoteAuthor,
            columns: b.columns,
            rows: b.rows?.slice(0, 40),
            items: b.items?.map((it) => ({
              id: it.id,
              label: it.label,
              sublabel: it.sublabel,
              value: it.value,
              tag: it.tag,
              done: it.done,
              fileName: it.fileName,
              mimeType: it.mimeType,
            })),
          }));

        const compactExisting = {
          title: page.title,
          subtitle: page.subtitle,
          theme: page.theme,
          hero: {
            heading: page.hero.heading,
            description: page.hero.description,
            badgeText: page.hero.badgeText,
          },
          blocks: serializeBlocks(page.blocks),
          screens: page.screens?.map((scr) => ({
            id: scr.id,
            title: scr.title,
            isWelcomeScreen: scr.isWelcomeScreen,
            ctaLabel: scr.ctaLabel,
            ctaTargetScreenId: scr.ctaTargetScreenId,
            hero: scr.hero
              ? {
                  heading: scr.hero.heading,
                  description: scr.hero.description,
                  badgeText: scr.hero.badgeText,
                }
              : undefined,
            blocks: serializeBlocks(scr.blocks),
          })),
        };

        const res = await fetch('/api/ai/design-page', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: tweakPrompt,
            existingDesign: compactExisting,
            attachments: sendableAttachments,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Could not redesign AI page.');
        }
        const design = data.design;

        if (typeof design?.generatedHtml === 'string' && design.generatedHtml.trim().length >= 180) {
          const upgradedHtml = resolveAssetTokensInHtml(design.generatedHtml, attachments);
          const applyUpgrade = (list: AiCustomPage[]) =>
            list.map((p) =>
              p.id === page.id
                ? {
                    ...p,
                    previousSnapshot: {
                      hero: p.hero,
                      blocks: p.blocks,
                      screens: p.screens,
                    },
                    title: p.title !== page.title ? p.title : design.title || p.title,
                    subtitle: design.subtitle || p.subtitle,
                    iconName: design.iconName || p.iconName,
                    theme: design.theme || p.theme,
                    hero: design.hero || p.hero,
                    blocks: [],
                    screens: undefined,
                    generatedHtml: upgradedHtml,
                  }
                : p
            );

          if (activeChannelIdRef.current === originChannelId) {
            updateAiPages(applyUpgrade);
          } else if (originChannelId) {
            const snap = await loadChannelData(originChannelId);
            await saveAiPages(originChannelId, applyUpgrade(snap.aiPages));
          }

          setAiJobs((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? { ...j, status: 'completed', label: design.title || page.title }
                : j
            )
          );
          return;
        }

        const existingItemMap = new Map<string, AiBlockItem>();
        const collectItemImgs = (blks: AiPageBlock[]) => {
          for (const blk of blks) {
            for (const it of blk.items ?? []) {
              if (it.imageDataUrl || it.blobKey) existingItemMap.set(it.id, it);
            }
          }
        };
        collectItemImgs(page.blocks);
        page.screens?.forEach((scr) => collectItemImgs(scr.blocks));

        const mergeBlocks = (rawBlks: AiPageBlock[]): AiPageBlock[] =>
          rawBlks.map((blk) => ({
            ...blk,
            items: blk.items?.map((it) => {
              const prevIt = existingItemMap.get(it.id);
              return {
                ...it,
                imageDataUrl: it.imageDataUrl || prevIt?.imageDataUrl,
                posterDataUrl: it.posterDataUrl || prevIt?.posterDataUrl,
                blobKey: it.blobKey || prevIt?.blobKey,
                fileName: it.fileName || prevIt?.fileName,
                fileSize: it.fileSize ?? prevIt?.fileSize,
                mimeType: it.mimeType || prevIt?.mimeType,
                preserveOriginal: it.preserveOriginal ?? prevIt?.preserveOriginal,
              };
            }),
          }));

        const existingScreenHeroes = new Map<string, string>();
        page.screens?.forEach((s) => {
          if (s.hero?.bannerImageDataUrl) existingScreenHeroes.set(s.id, s.hero.bannerImageDataUrl);
        });

        const mergedScreens: AiAppScreen[] | undefined = Array.isArray(design.screens)
          ? design.screens.map((scr: AiAppScreen) => ({
              ...scr,
              hero: scr.hero
                ? {
                    ...scr.hero,
                    bannerImageDataUrl:
                      scr.hero.bannerImageDataUrl || existingScreenHeroes.get(scr.id),
                  }
                : undefined,
              blocks: mergeBlocks(scr.blocks ?? []),
            }))
          : undefined;

        const updated = injectExactAttachmentsIntoPage(
          {
            ...page,
            previousSnapshot: {
              hero: page.hero,
              blocks: page.blocks,
              screens: page.screens,
            },
            title: design.title || page.title,
            subtitle: design.subtitle || page.subtitle,
            iconName: design.iconName || page.iconName,
            layoutStyle: design.layoutStyle || page.layoutStyle,
            theme: design.theme || page.theme,
            hero: {
              ...(design.hero || page.hero),
              bannerImageDataUrl: design.hero?.bannerImageDataUrl || page.hero.bannerImageDataUrl,
            },
            blocks: mergeBlocks(design.blocks ?? page.blocks),
            screens: mergedScreens ?? page.screens,
          },
          attachments
        );

        const applyStructured = (list: AiCustomPage[]) =>
          list.map((p) => (p.id === page.id ? updated : p));

        if (activeChannelIdRef.current === originChannelId) {
          updateAiPages(applyStructured);
        } else if (originChannelId) {
          const snap = await loadChannelData(originChannelId);
          await saveAiPages(originChannelId, applyStructured(snap.aiPages));
        }

        setAiJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? { ...j, status: 'completed', label: updated.title || page.title }
              : j
          )
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : lang === 'ar'
            ? 'تعذر تطبيق التعديل، وتم الحفاظ على تطبيقكِ الأصلي.'
            : 'Could not apply AI update; your original app was preserved.';
        setAiJobs((prev) =>
          prev.map((j) => (j.id === jobId ? { ...j, status: 'error', errorMessage: msg } : j))
        );
      }
    })();
  };

  const handleDeleteAiPage = (id: string) => {
    const target = aiPages.find((p) => p.id === id);
    if (target) {
      if (target.hostedApp?.appId && authToken) {
        void fetch(`/api/hosted-apps/${encodeURIComponent(target.hostedApp.appId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${authToken}` },
        }).catch(() => {});
      }
      const cleanBlocks = (blks: AiPageBlock[]) => {
        for (const blk of blks) {
          for (const it of blk.items ?? []) {
            if (it.blobKey) void deleteMediaBlob(it.blobKey);
          }
        }
      };
      cleanBlocks(target.blocks);
      target.screens?.forEach((scr) => cleanBlocks(scr.blocks));
    }
    updateAiPages((prev) => prev.filter((p) => p.id !== id));
    if (activeSection === `ai-page:${id}`) {
      setActiveSection('pages-library');
    }
  };

  const handleApplyAppTheme = (
    palette: CustomThemePalette,
    featuredQuote?: string,
    tagline?: string
  ) => {
    updateProfile({
      ...profile,
      customPalette: palette,
      featuredQuote: featuredQuote || profile.featuredQuote,
      bio: tagline || profile.bio,
      themeEditsCount: (profile.themeEditsCount ?? 0) + 1,
    });
  };

  // Resolve displayed data: either owner's channel or strict read-only visitor view
  const isReadOnlyVisitor = Boolean(visitorView && !visitorView.canEdit);

  const displayedProfile: ChannelProfile = useMemo(() => {
    if (!visitorView) return profile;
    const snapProf = visitorView.snapshot?.profile ?? {};
    return {
      ...DEFAULT_PROFILE,
      ...snapProf,
      userName: visitorView.channel.userName,
      displayName: snapProf.displayName || visitorView.channel.channelName,
      handle: snapProf.handle || `@${visitorView.channel.username}`,
      avatarDataUrl: snapProf.avatarDataUrl ?? visitorView.channel.avatarDataUrl ?? null,
      status: visitorView.channel.status,
      uiLanguage: lang,
    };
  }, [visitorView, profile, lang]);

  const displayedCollections: ChannelCollection[] = useMemo(() => {
    if (!visitorView) return collections;
    return visitorView.snapshot?.collections ?? [];
  }, [visitorView, collections]);

  const displayedPosts: ChannelPost[] = useMemo(() => {
    if (!visitorView) return posts;
    return visitorView.snapshot?.posts ?? [];
  }, [visitorView, posts]);

  const displayedAiPages: AiCustomPage[] = useMemo(() => {
    if (!visitorView) return aiPages;
    return visitorView.snapshot?.aiPages ?? [];
  }, [visitorView, aiPages]);

  const favorites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((p) => {
      if (!p.liked) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.quote.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [posts, searchQuery]);

  const activeLightboxPost = useMemo(
    () => displayedPosts.find((p) => p.id === lightboxPostId) ?? null,
    [displayedPosts, lightboxPostId]
  );

  const activeAiPage = useMemo(() => {
    if (!activeSection.startsWith('ai-page:')) return null;
    const id = activeSection.slice('ai-page:'.length);
    return displayedAiPages.find((p) => p.id === id) ?? null;
  }, [activeSection, displayedAiPages]);

  const isBuiltInAppSection = useMemo(
    () => !isReadOnlyVisitor && MINI_APP_CATALOG.some((item) => item.id === activeSection),
    [activeSection, isReadOnlyVisitor]
  );

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-full border-2 border-[var(--accent-cocoa)] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm font-medium text-[var(--ink-secondary)]">Loading My Channel...</p>
        </div>
      </div>
    );
  }

  // Per-channel private lock screen
  if (!authToken || !activeChannel) {
    return (
      <AuthLockScreen
        lang={lockScreenLang}
        pendingInviteCode={pendingInviteCode}
        onToggleLang={() => setLockScreenLang((l) => (l === 'ar' ? 'en' : 'ar'))}
        onAuthenticated={({ token, channel, lang: chosenLang }) => {
          saveSessionToken(token);
          configureCloudMediaSync(token, channel.id);
          setLockScreenLang(chosenLang);
          setAuthToken(token);
          setActiveChannel(channel);
          void evaluateRankTransition(channel, token);
        }}
      />
    );
  }

  if (!ready) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-full border-2 border-[var(--accent-cocoa)] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm font-medium text-[var(--ink-secondary)]">Loading My Channel...</p>
        </div>
      </div>
    );
  }

  if (!profile.hasCompletedOnboarding && !visitorView) {
    return (
      <OnboardingFlow
        initialLang={profile.uiLanguage ?? lockScreenLang}
        initialName={profile.userName || activeChannel.userName}
        initialChannelName={profile.displayName || activeChannel.channelName}
        onComplete={({ userName, displayName, uiLanguage }) => {
          const cleanHandle =
            activeChannel.username ||
            userName
              .toLowerCase()
              .replace(/[^a-z0-9\u0600-\u06FF]+/gi, '_')
              .replace(/^_+|_+$/g, '') ||
            'my_channel';
          updateProfile({
            ...profile,
            userName,
            displayName,
            uiLanguage,
            handle: `@${cleanHandle}`,
            hasCompletedOnboarding: true,
          });
          setActiveSection('home');
        }}
      />
    );
  }

  return (
    <div
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className="min-h-screen bg-[var(--bg-canvas)] text-[var(--ink-primary)] flex transition-colors"
    >
      {/* Left Oat-Taupe Rail with Top Avatar + Status Ring + Curved Active Tabs */}
      <Sidebar
        profile={displayedProfile}
        visibility={visitorView ? visitorView.channel.visibility : activeChannel.visibility}
        activeSection={activeSection}
        onNavigate={handleNavigate}
        motto={displayedProfile.motto}
        lang={lang}
        onToggleLanguage={() =>
          updateProfile({ ...profile, uiLanguage: lang === 'en' ? 'ar' : 'en' })
        }
        onLockChannel={handleLockChannel}
        enabledApps={enabledApps}
        aiPages={displayedAiPages}
        onRemoveApp={handleToggleApp}
        onRemoveAiPage={handleDeleteAiPage}
        onUpdateStatus={handleUpdateStatus}
        onUploadStatusFiles={handleUploadStatusFiles}
        onRemoveStatusMedia={handleRemoveStatusMedia}
        onOpenStatusViewer={() =>
          setStatusViewerTarget({
            channelId: visitorView?.channel.id ?? activeChannel.id,
            channelName: displayedProfile.displayName,
            handle: displayedProfile.handle,
            avatarDataUrl: displayedProfile.avatarDataUrl,
            avatarColor: visitorView?.channel.avatarColor ?? activeChannel.avatarColor,
            visibility: visitorView?.channel.visibility ?? activeChannel.visibility,
            status:
              (visitorView
                ? visitorView.channel.status
                : profile.status ?? activeChannel.status) ?? {
                mood: 'creating',
                text: '',
                ringColor: '#22C55E',
              },
            isOwner: !isReadOnlyVisitor,
          })
        }
        desktopCollapsed={desktopSidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        readOnlyVisitor={isReadOnlyVisitor}
        onExitVisitor={() => {
          setVisitorView(null);
          setLightboxPostId(null);
          setActiveSection('home');
        }}
      />

      {/* Right Main Column: Header + Content Canvas */}
      <div className="flex-1 min-w-0 flex flex-col">
        <TopNav
          profile={displayedProfile}
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q);
            if (q && activeSection !== 'home' && activeSection !== 'profile') {
              setActiveSection('home');
            }
          }}
          onNavigate={handleNavigate}
          favoritesCount={posts.filter((p) => p.liked).length}
          onToggleMobileMenu={() => setMobileMenuOpen((v) => !v)}
          onToggleSidebar={() => {
            if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches) {
              setDesktopSidebarCollapsed((v) => !v);
            } else {
              setMobileMenuOpen((v) => !v);
            }
          }}
          sidebarCollapsed={desktopSidebarCollapsed}
          onLockChannel={handleLockChannel}
          onOpenInviteModal={() => setInviteModalOpen(true)}
          invites={invites}
          onAcceptInvite={handleAcceptInvite}
          onDismissInvite={handleDismissInvite}
          onJoinByInviteCode={handleJoinByInviteCode}
          readOnlyVisitor={isReadOnlyVisitor}
          onExitVisitor={() => {
            setVisitorView(null);
            setLightboxPostId(null);
            setActiveSection('home');
          }}
        />

        <main
          className={
            activeAiPage?.hostedApp || activeAiPage?.generatedHtml
              ? 'flex-1 min-w-0 flex flex-col'
              : 'flex-1 min-w-0 pb-12 overflow-x-hidden'
          }
        >
          {activeSection === 'home' && (
            <ChannelShowcaseView
              profile={displayedProfile}
              posts={displayedPosts}
              collections={displayedCollections}
              aiPages={displayedAiPages}
              searchQuery={searchQuery}
              selectedCategory={selectedCategory}
              readOnly={isReadOnlyVisitor}
              channelStatus={
                visitorView
                  ? visitorView.channel.status
                  : profile.status ?? activeChannel.status
              }
              channelVisibility={
                visitorView ? visitorView.channel.visibility : activeChannel.visibility
              }
              reportsCount={visitorView?.channel.reportsCount ?? 0}
              hasReported={Boolean(
                visitorView?.channel.reportedByChannelIds?.includes(activeChannel.id)
              )}
              onSelectCategory={setSelectedCategory}
              onToggleLike={handleToggleLike}
              onToggleMemory={handleToggleMemory}
              onOpenPost={(p) => setLightboxPostId(p.id)}
              onEditPost={handleEditPost}
              onQuickReplaceImage={handleQuickReplaceImage}
              onQuickUpdateAvatar={handleQuickUpdateAvatar}
              onQuickUpdateBanner={handleQuickUpdateBanner}
              onQuickUpdateFolderCover={handleUpdateFolderCover}
              onNavigate={handleNavigate}
              onLoadSamples={handleLoadSamples}
              onOpenInviteModal={() => setInviteModalOpen(true)}
              onOpenStatusViewer={() =>
                setStatusViewerTarget({
                  channelId: visitorView?.channel.id ?? activeChannel.id,
                  channelName: displayedProfile.displayName,
                  handle: displayedProfile.handle,
                  avatarDataUrl: displayedProfile.avatarDataUrl,
                  avatarColor: visitorView?.channel.avatarColor ?? activeChannel.avatarColor,
                  visibility: visitorView?.channel.visibility ?? activeChannel.visibility,
                  status:
                    (visitorView
                      ? visitorView.channel.status
                      : profile.status ?? activeChannel.status) ?? {
                      mood: 'creating',
                      text: '',
                      ringColor: '#22C55E',
                    },
                  isOwner: !isReadOnlyVisitor,
                })
              }
              onReportChannel={
                visitorView ? () => void handleReportChannel(visitorView.channel.id) : undefined
              }
              onExitVisitorMode={
                visitorView
                  ? () => {
                      setVisitorView(null);
                      setLightboxPostId(null);
                      setActiveSection('home');
                    }
                  : undefined
              }
            />
          )}

          {activeSection === 'memories' && (
            <MemoriesView
              lang={lang}
              posts={displayedPosts}
              readOnly={isReadOnlyVisitor}
              onOpenPost={(p) => setLightboxPostId(p.id)}
              onUpdatePost={handleUpdateSinglePost}
              onNavigate={handleNavigate}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'leaderboard' && (
            <LeaderboardView
              lang={lang}
              activeChannel={activeChannel}
              channels={publicChannels}
              onRefresh={refreshPublicChannels}
              onVisitChannel={(id) => handleVisitChannel(id)}
              onReportChannel={handleReportChannel}
              onViewStatus={(ch) =>
                setStatusViewerTarget({
                  channelId: ch.id,
                  channelName: ch.channelName,
                  handle: `@${ch.username}`,
                  avatarDataUrl: ch.avatarDataUrl,
                  avatarColor: ch.avatarColor,
                  visibility: ch.visibility,
                  status: ch.status,
                  isOwner: ch.id === activeChannel.id,
                })
              }
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'profile' && (
            <ProfileDashboardView
              profile={profile}
              posts={posts}
              collections={collections}
              searchQuery={searchQuery}
              onToggleLike={handleToggleLike}
              onToggleMemory={handleToggleMemory}
              onOpenPost={(p) => setLightboxPostId(p.id)}
              onEditPost={handleEditPost}
              onQuickReplaceImage={handleQuickReplaceImage}
              onQuickUpdateAvatar={handleQuickUpdateAvatar}
              onNavigate={handleNavigate}
              onLoadSamples={handleLoadSamples}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'collections' && (
            <CollectionsView
              lang={lang}
              collections={collections}
              posts={posts}
              onCreateCollection={handleCreateCollection}
              onUpdateCollectionCover={handleUpdateFolderCover}
              onDeleteCollection={handleDeleteCollection}
              onToggleLike={handleToggleLike}
              onOpenPost={(p) => setLightboxPostId(p.id)}
              onEditPost={handleEditPost}
              onQuickReplaceImage={handleQuickReplaceImage}
              onNavigate={handleNavigate}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'favorites' && (
            <div className="max-w-[1180px] mx-auto px-4 md:px-7 py-6 space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[var(--ink-primary)] flex items-center gap-2">
                    <Heart className="w-5 h-5 text-[var(--accent-cocoa)]" />
                    <span>{lang === 'ar' ? 'المفضلة' : 'Favorites'}</span>
                  </h1>
                  <p className="text-sm text-[var(--ink-secondary)] mt-0.5">
                    {lang === 'ar'
                      ? 'الفيديوهات والصور والقولات المفضلة لديكِ في مكان واحد.'
                      : 'Your cherished videos, photos, and quotes collected in one place.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleNavigate('studio')}
                  className="px-4 py-2 rounded-full bg-[var(--accent-cocoa)] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'رفع ملف' : 'Upload Media'}</span>
                </button>
              </div>

              {favorites.length === 0 ? (
                <div className="rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-warm)] py-14 px-6 text-center flex flex-col items-center">
                  <EmptyStateCardsIllustration className="w-40 h-32 mb-2" />
                  <h2 className="font-display text-xl font-bold">
                    {lang === 'ar' ? 'لا توجد مفضلات بعد' : 'No favorites yet'}
                  </h2>
                  <p className="text-sm text-[var(--ink-secondary)] max-w-md mt-1.5">
                    {lang === 'ar'
                      ? 'اضغطي على أيقونة القلب على أي صورة أو فيديو لحفظه هنا.'
                      : 'Click the heart icon on any card in your channel to save it to Favorites.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleNavigate('home')}
                    className="mt-5 px-5 py-2.5 rounded-full bg-[var(--accent-cocoa)] text-white text-sm font-semibold"
                  >
                    {lang === 'ar' ? 'تصفح قناتي' : 'Browse My Channel'}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {favorites.map((post) => (
                    <PostCard
                      key={post.id}
                      post={post}
                      collection={collections.find((c) => c.id === post.collectionId)}
                      onToggleLike={handleToggleLike}
                      onToggleMemory={handleToggleMemory}
                      onOpen={(p) => setLightboxPostId(p.id)}
                      onEdit={handleEditPost}
                      onQuickReplaceImage={handleQuickReplaceImage}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {!isReadOnlyVisitor && activeSection === 'studio' && (
            <StudioView
              lang={lang}
              collections={collections}
              editingPost={editingPost}
              onCancelEdit={() => setEditingPost(null)}
              onSavePosts={handleSaveStudioPosts}
              onCreateCollection={handleCreateCollection}
              onNavigate={handleNavigate}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'customize' && (
            <CustomizeChannelView
              profile={profile}
              visibility={activeChannel.visibility}
              authToken={authToken}
              onSaveProfile={updateProfile}
              onChangeVisibility={handleChangeVisibility}
              onUploadStatusFiles={handleUploadStatusFiles}
              onRemoveStatusMedia={handleRemoveStatusMedia}
              onOpenStatusViewer={() =>
                setStatusViewerTarget({
                  channelId: activeChannel.id,
                  channelName: profile.displayName,
                  handle: profile.handle,
                  avatarDataUrl: profile.avatarDataUrl,
                  avatarColor: activeChannel.avatarColor,
                  visibility: activeChannel.visibility,
                  status: profile.status ?? activeChannel.status,
                  isOwner: true,
                })
              }
              onOpenInviteModal={() => setInviteModalOpen(true)}
              onNavigate={handleNavigate}
              onDeleteChannel={handleDeleteChannel}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'pages-library' && (
            <PagesLibraryView
              lang={lang}
              enabledApps={enabledApps}
              aiPages={aiPages}
              onToggleApp={handleToggleApp}
              onEnableAll={() => updateEnabledApps(MINI_APP_CATALOG.map((m) => m.id))}
              onClearApps={() => updateEnabledApps([])}
              onDeleteAiPage={handleDeleteAiPage}
              onNavigate={handleNavigate}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'ai-designer' && (
            <AiDesignerView
              lang={lang}
              currentPalette={profile.customPalette}
              aiPages={aiPages}
              backgroundAiRunningCount={
                aiJobs.filter((j) => j.status === 'running' && j.channelId === activeChannel.id).length
              }
              onCreateAiPage={handleCreateAiPage}
              onCreateManualPage={handleCreateManualPage}
              onCreateHostedApp={handleCreateHostedApp}
              onApplyAppTheme={handleApplyAppTheme}
              onResetAppTheme={() => updateProfile({ ...profile, customPalette: null })}
              onOpenAiPage={(id) => handleNavigate(`ai-page:${id}`)}
            />
          )}

          {!isReadOnlyVisitor && activeSection === 'help' && (
            <HelpView
              profile={profile}
              collections={collections}
              posts={posts}
              onNavigate={handleNavigate}
              onLoadSamples={handleLoadSamples}
              onReopenWelcome={() => updateProfile({ ...profile, hasCompletedOnboarding: false })}
            />
          )}

          {isBuiltInAppSection && (
            <BuiltInAppRenderer
              appId={activeSection as BuiltInAppId}
              appState={(miniAppState[activeSection] as Record<string, unknown>) ?? {}}
              onUpdateState={(next) => updateSingleMiniAppState(activeSection as BuiltInAppId, next)}
              onRemoveFromSidebar={handleToggleApp}
              lang={lang}
              userName={profile.userName || profile.displayName}
            />
          )}

          {activeAiPage && (
            <AiPageRenderer
              page={activeAiPage}
              lang={lang}
              readOnly={isReadOnlyVisitor}
              initialNotice={aiPageNotices[activeAiPage.id] ?? null}
              isRedesigningInBackground={aiJobs.some(
                (j) =>
                  j.kind === 'edit' &&
                  j.targetPageId === activeAiPage.id &&
                  j.status === 'running'
              )}
              onDismissInitialNotice={() =>
                setAiPageNotices((prev) => {
                  const next = { ...prev };
                  delete next[activeAiPage.id];
                  return next;
                })
              }
              onUpdatePage={(updated) =>
                updateAiPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
              }
              onDeletePage={handleDeleteAiPage}
              onReplaceHostedApp={handleReplaceHostedApp}
              onRedesignWithAi={handleRedesignAiPage}
            />
          )}
        </main>
      </div>

      <PostLightboxModal
        post={activeLightboxPost}
        readOnly={isReadOnlyVisitor}
        collection={
          activeLightboxPost
            ? displayedCollections.find((c) => c.id === activeLightboxPost.collectionId)
            : undefined
        }
        onClose={handleCloseLightbox}
        onToggleLike={handleToggleLike}
        onToggleMemory={handleToggleMemory}
        onEdit={handleEditPost}
        onDelete={handleDeletePost}
        onQuickReplaceImage={handleQuickReplaceImage}
      />

      <InviteUsersModal
        isOpen={inviteModalOpen}
        lang={lang}
        activeChannel={activeChannel}
        channels={publicChannels}
        onClose={() => setInviteModalOpen(false)}
        onSendInvite={handleSendInvite}
        onRotateInviteCode={handleRotateInviteCode}
        onJoinByInviteCode={handleJoinByInviteCode}
      />

      <StatusViewerModal
        target={statusViewerTarget}
        lang={lang}
        authToken={authToken}
        viewerChannelId={activeChannel.id}
        onClose={() => setStatusViewerTarget(null)}
        onUploadStatusFiles={handleUploadStatusFiles}
        onRemoveStatusMedia={handleRemoveStatusMedia}
      />

      {/* Confetti Cannon Celebration strictly on Main Home screen when climbing to a higher rank */}
      {celebrationRank !== null && activeSection === 'home' && !isReadOnlyVisitor && (
        <ConfettiCannonOverlay
          lang={lang}
          newRank={celebrationRank}
          channelName={profile.displayName || activeChannel.channelName}
          onClose={() => setCelebrationRank(null)}
        />
      )}

      {/* Global Floating Background AI Jobs Tray (persists seamlessly across page navigation) */}
      {!isReadOnlyVisitor &&
        aiJobs.some((j) => j.channelId === activeChannel.id) && (
          <div
            className="fixed bottom-4 end-4 z-50 w-80 max-w-[calc(100vw-2rem)] space-y-2"
            aria-live="polite"
          >
            {aiJobs
              .filter((j) => j.channelId === activeChannel.id)
              .slice(0, 3)
              .map((job) => (
                <div
                  key={job.id}
                  className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-warm)] shadow-[0_12px_32px_rgba(51,36,25,0.16)] p-3 flex items-start gap-2.5"
                >
                  <div className="mt-0.5 shrink-0">
                    {job.status === 'running' ? (
                      <Loader2 className="w-4 h-4 text-[var(--accent-cocoa)] animate-spin" />
                    ) : job.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#2E7D4A]" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#9E392B]" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <p className="text-xs font-bold text-[var(--ink-primary)] truncate" dir="auto">
                      {job.status === 'running'
                        ? job.kind === 'create'
                          ? lang === 'ar'
                            ? 'جاري تصميم وبناء التطبيق...'
                            : 'Building your AI app...'
                          : lang === 'ar'
                          ? 'جاري تعديل التطبيق في الخلفية...'
                          : 'Updating app in background...'
                        : job.status === 'completed'
                        ? job.kind === 'create'
                          ? lang === 'ar'
                            ? 'اكتمل بناء التطبيق!'
                            : 'App is ready!'
                          : lang === 'ar'
                          ? 'تم تحديث التطبيق بأمان!'
                          : 'App updated safely!'
                        : lang === 'ar'
                        ? 'تعذّر إكمال المهمة'
                        : 'AI task failed'}
                    </p>
                    <p className="text-[11px] text-[var(--ink-secondary)] truncate" dir="auto">
                      {job.status === 'error' ? job.errorMessage || job.label : job.label}
                    </p>
                    {job.status === 'completed' && job.targetPageId && (
                      <button
                        type="button"
                        onClick={() => {
                          handleNavigate(`ai-page:${job.targetPageId}`);
                          setAiJobs((prev) => prev.filter((x) => x.id !== job.id));
                        }}
                        className="mt-1 px-3 py-1 rounded-full bg-[var(--accent-cocoa)] hover:bg-[var(--accent-cocoa-hover)] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                      >
                        <span>{lang === 'ar' ? 'فتح التطبيق' : 'Open App'}</span>
                        <ArrowRight className={`w-3 h-3 ${lang === 'ar' ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                  </div>
                  {job.status !== 'running' && (
                    <button
                      type="button"
                      onClick={() => setAiJobs((prev) => prev.filter((x) => x.id !== job.id))}
                      aria-label="Dismiss notification"
                      className="p-1 rounded-full text-[var(--ink-secondary)] hover:bg-[var(--bg-soft)] shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
          </div>
        )}
    </div>
  );
}
