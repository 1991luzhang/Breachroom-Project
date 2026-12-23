import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  LogIn,
  LogOut,
  Moon,
  Shield,
  Sun,
  Upload,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AcademyChallengeSummary } from '../shared/academy';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../shared/eligibility';
import type { FeedbackKind } from '../shared/feedback';
import {
  canAccessCampaignRoom,
  getCampaignAccessibleRoomLimit,
} from '../shared/guestEntitlements';
import {
  INITIAL_ACADEMY_HUB_FILTERS,
  type AcademyHubFilters,
} from './components/AcademyHubView';
import type { CampaignSubView } from './components/CampaignModeView';
import {
  INITIAL_DYNAMIC_DRAFT,
  INITIAL_LIBRARY_QUERY,
} from './components/dynamic/dynamicWorkspaceHelpers';
import { GlobalFooter } from './components/GlobalFooter';
import { LandingPage } from './components/LandingPage';
import { TermsEligibilityView } from './components/TermsEligibilityView';
import type {
  CampaignRoomLaunchMode,
  RoomCompletionCallbackPayload,
} from './components/RoomWorkspace';
import { CloudSyncIndicator, LoadingStateCard, StatusBanner } from './components/workspace';
import { AiAssistantProvider } from './contexts/AiAssistantContext';
import { useAuth } from './contexts/AuthContext';
import { useUiSettings } from './contexts/UiSettingsContext';
import type { FeedbackContextInfo } from './utils/feedback';
import { ROOMS } from './data/levels';
import type {
  CloudSyncStatus,
  Difficulty,
  DynamicSessionDraft,
  PlayerProgress,
  RoomCompletionRecord,
  SavedChallengeLibraryQuery,
} from './types/game';
import {
  achievementIdsToTitles,
  reconcilePlayerAchievements,
} from './utils/achievements';
import { resolveAccountNavDisplayName } from './utils/accountProfile';
import { ACCOUNT_DELETION_COMPLETED_MESSAGE } from './utils/accountDeletionClient';
import {
  getPendingSignOutWarnings,
  isUidStorageWriteAllowed,
  subscribeAccountSignOut,
  type PendingSyncWarning,
} from './utils/accountSessionCleanup';
import { isAdminUser } from './utils/admin';
import {
  syncCampaignSummaryToFirestore,
  syncRoomCompletionToFirestore,
  syncUserProfileToFirestore,
} from './utils/firestoreSync';
import {
  acceptServerEligibility,
  EligibilityVerificationError,
  fetchServerEligibilityStatus,
} from './utils/eligibilityClient';
import { onEligibilityRequired } from './utils/eligibilityTransport';
import { isAbortError, isTimeoutError } from './utils/fetchWithTimeout';
import { scrollToPageTopImmediate } from './utils/scrollNavigation';
import { soundFX } from './utils/sound';
import {
  CampaignApiError,
  createEmptyProgress,
  fetchAccountProgress,
  getPendingGuestMigrationCandidate,
  getStorageScope,
  type GuestMigrationCandidate,
  hasMeaningfulCampaignProgress,
  loadCachedProgress,
  loadProgress,
  markGuestSnapshotClaimed,
  markGuestSnapshotDismissed,
  markServerIntelRead,
  mergeServerCampaignRoomDraftsMap,
  migrateLocalProgressToServer,
  saveProgress,
  type ServerProgressDTO,
} from './utils/storage';

type AppView = 'home' | 'academy' | 'campaign' | 'dynamic' | 'admin';

type LegalPage = 'privacy' | 'terms';
type LegalPageEntryOrigin = 'in_app' | 'direct';

interface AppHistoryState {
  view: AppView;
  campaignSubView: CampaignSubView;
  roomId: number | null;
  legalPage?: LegalPage | null;
  legalEntryOrigin?: LegalPageEntryOrigin;
  legalDepth?: number;
  privacyPolicyOpen: boolean;
  privacyEntryOrigin?: LegalPageEntryOrigin;
}

const PRIVACY_POLICY_PATH = '/privacy-policy';
const TERMS_OF_SERVICE_PATH = '/terms-of-service';

function getLegalPagePath(page: LegalPage): string {
  return page === 'terms' ? TERMS_OF_SERVICE_PATH : PRIVACY_POLICY_PATH;
}

function getLegalSectionHashPrefix(page: LegalPage): string {
  return page === 'terms' ? '#terms-of-service-' : '#privacy-policy-';
}

function getLegalPageFromPathname(pathname: string): LegalPage | null {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized === PRIVACY_POLICY_PATH) return 'privacy';
  if (normalized === TERMS_OF_SERVICE_PATH) return 'terms';
  return null;
}

function getLegalPageFromLocation(loc: { pathname: string; hash: string }): LegalPage | null {
  const byPath = getLegalPageFromPathname(loc.pathname);
  if (byPath) return byPath;
  if (loc.hash === '#privacy-policy' || loc.hash.startsWith('#privacy-policy-')) {
    return 'privacy';
  }
  if (loc.hash === '#terms-of-service' || loc.hash.startsWith('#terms-of-service-')) {
    return 'terms';
  }
  return null;
}

function resolveHistoryLegalPage(
  state: Partial<AppHistoryState> | null | undefined
): LegalPage | null {
  if (!state) return null;
  if (state.legalPage === 'privacy' || state.legalPage === 'terms') {
    return state.legalPage;
  }
  if (state.privacyPolicyOpen) {
    return 'privacy';
  }
  return null;
}

function getAppReturnUrl(loc: { pathname: string; search: string }): string {
  if (getLegalPageFromPathname(loc.pathname) !== null) {
    return '/';
  }
  return `${loc.pathname || '/'}${loc.search || ''}`;
}

const AcademyHubView = lazy(() =>
  import('./components/AcademyHubView').then((m) => ({ default: m.AcademyHubView }))
);
const AdminActivityView = lazy(() =>
  import('./components/AdminActivityView').then((m) => ({ default: m.AdminActivityView }))
);
const AccountProfileModal = lazy(() =>
  import('./components/AccountProfileModal').then((m) => ({
    default: m.AccountProfileModal,
  }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const CampaignModeView = lazy(() =>
  import('./components/CampaignModeView').then((m) => ({
    default: m.CampaignModeView,
  }))
);
const DynamicChallengeWorkspace = lazy(() =>
  import('./components/DynamicChallengeWorkspace').then((m) => ({
    default: m.DynamicChallengeWorkspace,
  }))
);
const FeedbackModal = lazy(() =>
  import('./components/FeedbackModal').then((m) => ({ default: m.FeedbackModal }))
);
const PrivacyPolicyView = lazy(() =>
  import('./components/PrivacyPolicyView').then((m) => ({ default: m.PrivacyPolicyView }))
);
const TermsOfServiceView = lazy(() =>
  import('./components/TermsOfServiceView').then((m) => ({ default: m.TermsOfServiceView }))
);
const RoomWorkspace = lazy(() =>
  import('./components/RoomWorkspace').then((m) => ({ default: m.RoomWorkspace }))
);

interface ScopedProgressState {
  scope: string;
  data: PlayerProgress;
}

type CampaignSyncStatus =
  | 'guest'
  | 'loading'
  | 'verified'
  | 'cached_readonly'
  | 'error_no_cache';

interface CampaignSyncState {
  scope: string;
  status: CampaignSyncStatus;
  error: string | null;
}

const CACHED_PROGRESS_SYNC_WARNING =
  'Unable to sync progress. Showing last saved progress.';
const UNAVAILABLE_NO_CACHE_ERROR =
  'Unable to load your account progress from the server right now. Check your connection and try again.';

function buildAuthoritativeProgress(
  serverProgress: ServerProgressDTO,
  preservedMuted: boolean
): PlayerProgress {
  return reconcilePlayerAchievements({
    playerId: createEmptyProgress(serverProgress.uid).playerId,
    callsign: serverProgress.callsign || '',
    completedRooms: { ...serverProgress.completedRooms },
    unlockedAchievements: [...serverProgress.unlockedAchievements],
    readIntelIds: [...serverProgress.readIntelIds],
    leaderboardHidden: serverProgress.leaderboardHidden === true,
    muted: preservedMuted,
  }).updated;
}

export default function App() {
  const {
    authReady,
    user,
    accountDisplayName,
    displayNameSource,
    providerDisplayName,
    getFreshToken,
    getAuthSessionEpoch,
    reauthenticateWithGoogle,
    reauthenticateWithPassword,
    completeDeletedAccountSignOut,
    signOutUser,
    updateAccountDisplayName,
    resetAccountDisplayNameToProvider,
  } = useAuth();
  const { theme, muted, toggleTheme, toggleMuted } = useUiSettings();
  const activeScope = getStorageScope(user?.uid ?? null);
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;

  const [progressState, setProgressState] = useState<ScopedProgressState>(() => ({
    scope: 'guest',
    data: reconcilePlayerAchievements(loadProgress(null)).updated,
  }));
  const progress = progressState.data;

  const [activeView, setActiveView] = useState<AppView>('home');
  const isAdmin = isAdminUser(user);
  const [campaignSubView, setCampaignSubView] = useState<CampaignSubView>('rooms');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [activeRoomLaunchMode, setActiveRoomLaunchMode] =
    useState<CampaignRoomLaunchMode>('play');
  const [activeRoomLaunchNonce, setActiveRoomLaunchNonce] = useState(0);
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [academyFilters, setAcademyFilters] = useState<AcademyHubFilters>(
    INITIAL_ACADEMY_HUB_FILTERS
  );
  const [dynamicLibraryQuery, setDynamicLibraryQuery] =
    useState<SavedChallengeLibraryQuery>(INITIAL_LIBRARY_QUERY);
  const [dynamicDraft, setDynamicDraft] = useState<DynamicSessionDraft>(INITIAL_DYNAMIC_DRAFT);
  const [activeAcademyChallenge, setActiveAcademyChallenge] =
    useState<AcademyChallengeSummary | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalInitialMode, setAuthModalInitialMode] = useState<'signin' | 'register'>('signin');
  const [accountModalUid, setAccountModalUid] = useState<string | null>(null);
  const accountModalOpen = Boolean(user && accountModalUid === user.uid);
  const [feedbackModalKind, setFeedbackModalKind] = useState<FeedbackKind | null>(null);
  const [eligibilityState, setEligibilityState] = useState<{
    scope: string;
    status: 'checking' | 'required' | 'accepted' | 'error';
    error: string | null;
    reacceptanceNotice: string | null;
    requiredTermsVersion: string;
    requiredPrivacyVersion: string;
  }>({
    scope: '',
    status: 'checking',
    error: null,
    reacceptanceNotice: null,
    requiredTermsVersion: CURRENT_TERMS_VERSION,
    requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
  });
  const [eligibilityCheckNonce, setEligibilityCheckNonce] = useState(0);
  const [eligibilitySubmitting, setEligibilitySubmitting] = useState(false);
  const [eligibilitySubmitError, setEligibilitySubmitError] = useState<string | null>(null);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [pendingFirestoreMirror, setPendingFirestoreMirror] = useState<{
    uid: string;
    progress: PlayerProgress;
  } | null>(null);
  const [pendingSignOutWarnings, setPendingSignOutWarnings] = useState<PendingSyncWarning[] | null>(
    null
  );
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [accountDeletedNotice, setAccountDeletedNotice] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const activeEligibility =
    !authReady || eligibilityState.scope !== activeScope
      ? {
          scope: activeScope,
          status: 'checking' as const,
          error: null,
          reacceptanceNotice: null,
          requiredTermsVersion: CURRENT_TERMS_VERSION,
          requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
        }
      : eligibilityState;
  const eligibilityAcknowledged = activeEligibility.status === 'accepted';
  const eligibilityAcknowledgedRef = useRef(eligibilityAcknowledged);
  eligibilityAcknowledgedRef.current = eligibilityAcknowledged;
  const initialDirectLegalPage =
    typeof window !== 'undefined' ? getLegalPageFromLocation(window.location) : null;
  const [activeLegalPage, setActiveLegalPage] = useState<LegalPage | null>(
    initialDirectLegalPage
  );
  const preLegalScrollYRef = useRef<number>(0);
  const restoreScrollOnLegalCloseRef = useRef<boolean>(false);
  const legalReturnUrlRef = useRef<string>(
    typeof window !== 'undefined' ? getAppReturnUrl(window.location) : '/'
  );
  const legalEntryOriginRef = useRef<LegalPageEntryOrigin>(
    initialDirectLegalPage ? 'direct' : 'in_app'
  );
  const legalDepthRef = useRef<number>(0);
  const [academyResetNonce, setAcademyResetNonce] = useState(0);
  const [dynamicOpenLibraryNonce, setDynamicOpenLibraryNonce] = useState(0);
  const [dynamicInitialView, setDynamicInitialView] = useState<'library'>('library');
  const [navigationScrollNonce, setNavigationScrollNonce] = useState(0);
  const mainRef = useRef<HTMLElement | null>(null);
  const [accountSyncNonce, setAccountSyncNonce] = useState(0);
  const [initializingAccount, setInitializingAccount] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null);
  const [pendingGuestMigration, setPendingGuestMigration] =
    useState<GuestMigrationCandidate | null>(null);
  const [migratingGuest, setMigratingGuest] = useState(false);
  const [campaignSyncState, setCampaignSyncState] = useState<CampaignSyncState>({
    scope: 'guest',
    status: 'guest',
    error: null,
  });

  const activeCampaignSync: CampaignSyncState =
    campaignSyncState.scope === activeScope
      ? campaignSyncState
      : {
          scope: activeScope,
          status: user ? 'loading' : 'guest',
          error: null,
        };
  const campaignSyncRef = useRef(activeCampaignSync);
  campaignSyncRef.current = activeCampaignSync;
  const isCampaignReadOnly = Boolean(
    user && activeCampaignSync.status === 'cached_readonly'
  );
  const isCampaignUnavailable = Boolean(
    user && activeCampaignSync.status === 'error_no_cache'
  );
  const campaignCloudSyncStatus: CloudSyncStatus = !user
    ? 'idle'
    : activeCampaignSync.status === 'loading'
      ? 'syncing'
      : activeCampaignSync.status === 'verified'
        ? 'synced'
        : activeCampaignSync.status === 'cached_readonly' ||
            activeCampaignSync.status === 'error_no_cache'
          ? 'error'
          : 'idle';
  const campaignCloudSyncTitle =
    campaignCloudSyncStatus === 'synced'
      ? 'Campaign progress synced with server'
      : undefined;
  const handleRetryCampaignSync = () => {
    soundFX.click();
    setAccountSyncNonce((n) => n + 1);
  };

  const authEpochRef = useRef(0);
  const lastScopeRef = useRef<string>('guest');
  const syncAbortRef = useRef<AbortController | null>(null);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;
  const userUidRef = useRef<string | null>(user?.uid ?? null);
  userUidRef.current = user?.uid ?? null;
  const applyingPopStateRef = useRef(false);
  const historyInitializedRef = useRef(false);

  const openAuthModal = (initialMode: 'signin' | 'register' = 'signin') => {
    setFeedbackModalKind(null);
    setAccountModalUid(null);
    setAuthModalInitialMode(initialMode);
    setAuthModalOpen(true);
  };
  const openSignUpModal = () => openAuthModal('register');

  const openAccountModal = () => {
    setAuthModalOpen(false);
    setFeedbackModalKind(null);
    setAccountModalUid(user?.uid ?? null);
  };

  const openFeedbackModal = (kind: FeedbackKind) => {
    setAuthModalOpen(false);
    setAccountModalUid(null);
    setFeedbackModalKind(kind);
  };

  const openLegalPage = (target: LegalPage) => {
    soundFX.click();
    setAuthModalOpen(false);
    setAccountModalUid(null);
    setFeedbackModalKind(null);
    if (activeLegalPage === target) {
      setNavigationScrollNonce((n) => n + 1);
      return;
    }
    if (activeLegalPage === null) {
      if (typeof window !== 'undefined') {
        preLegalScrollYRef.current = window.scrollY;
        legalReturnUrlRef.current = getAppReturnUrl(window.location);
      }
      legalEntryOriginRef.current = 'in_app';
      legalDepthRef.current = 1;
    } else {
      legalDepthRef.current = legalDepthRef.current + 1;
    }
    setActiveLegalPage(target);
    setNavigationScrollNonce((n) => n + 1);
  };

  const openPrivacyPolicy = () => openLegalPage('privacy');
  const openTermsOfService = () => openLegalPage('terms');

  const closeLegalPage = () => {
    soundFX.click();
    if (typeof window !== 'undefined' && window.history) {
      const cur = window.history.state as AppHistoryState | null;
      const curLegalPage = resolveHistoryLegalPage(cur);
      const curOrigin = cur?.legalEntryOrigin ?? cur?.privacyEntryOrigin;
      const stepsBack = Math.max(1, cur?.legalDepth ?? legalDepthRef.current ?? 1);
      if (curLegalPage !== null && curOrigin === 'in_app' && window.history.length > stepsBack) {
        restoreScrollOnLegalCloseRef.current = true;
        if (stepsBack === 1) {
          window.history.back();
        } else {
          window.history.go(-stepsBack);
        }
        return;
      }
    }
    legalDepthRef.current = 0;
    setActiveLegalPage(null);
    if (legalEntryOriginRef.current === 'direct') {
      setActiveView('home');
      setCampaignSubView('rooms');
      setActiveRoomId(null);
      setActiveAcademyChallenge(null);
      setNavigationScrollNonce((n) => n + 1);
      return;
    }
    if (typeof window !== 'undefined') {
      const targetY = preLegalScrollYRef.current;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    }
  };

  const handleContinueEligibility = async () => {
    if (!ageConfirmed || !termsAccepted || eligibilitySubmitting) return;
    soundFX.click();
    const targetScope = activeScope;
    const targetUid = user?.uid ?? null;
    const targetTermsVersion = activeEligibility.requiredTermsVersion || CURRENT_TERMS_VERSION;
    const targetPrivacyVersion =
      activeEligibility.requiredPrivacyVersion || CURRENT_PRIVACY_VERSION;

    setEligibilitySubmitting(true);
    setEligibilitySubmitError(null);
    try {
      let idToken: string | null = null;
      if (targetUid) {
        idToken = await getFreshTokenRef.current();
        if (activeScopeRef.current !== targetScope) return;
        if (!idToken) {
          throw new Error('Authentication session unavailable. Please sign in again.');
        }
      }

      const accepted = await acceptServerEligibility({
        idToken,
        termsVersion: targetTermsVersion,
        privacyVersion: targetPrivacyVersion,
      });
      if (activeScopeRef.current !== targetScope) return;

      setEligibilityState({
        scope: targetScope,
        status: 'accepted',
        error: null,
        reacceptanceNotice: null,
        requiredTermsVersion: accepted.termsVersion,
        requiredPrivacyVersion: accepted.privacyVersion,
      });
      setNavigationScrollNonce((n) => n + 1);
    } catch (err) {
      if (activeScopeRef.current !== targetScope) return;
      if (err instanceof EligibilityVerificationError && err.status === 409) {
        setAgeConfirmed(false);
        setTermsAccepted(false);
        setEligibilityState((prev) => ({
          ...prev,
          scope: targetScope,
          status: 'required',
          error: null,
          reacceptanceNotice: err.message,
          requiredTermsVersion: err.requiredTermsVersion || prev.requiredTermsVersion,
          requiredPrivacyVersion: err.requiredPrivacyVersion || prev.requiredPrivacyVersion,
        }));
      } else {
        setEligibilitySubmitError(
          err instanceof Error
            ? err.message
            : 'Unable to save your confirmation right now. Please try again.'
        );
      }
    } finally {
      if (activeScopeRef.current === targetScope) {
        setEligibilitySubmitting(false);
      }
    }
  };

  const navigateToMode = (
    target:
      | { view: 'home' }
      | { view: 'campaign'; subView?: CampaignSubView }
      | { view: 'academy' }
      | { view: 'dynamic' }
      | { view: 'admin' },
    options?: { playSound?: boolean }
  ) => {
    if (options?.playSound !== false) {
      soundFX.click();
    }
    if (!eligibilityAcknowledged && target.view !== 'home') {
      return;
    }
    if (
      activeLegalPage !== null &&
      target.view === 'home' &&
      activeView === 'home' &&
      activeRoomId === null &&
      activeAcademyChallenge === null &&
      typeof window !== 'undefined' &&
      window.history
    ) {
      const cur = window.history.state as AppHistoryState | null;
      const curLegalPage = resolveHistoryLegalPage(cur);
      const curOrigin = cur?.legalEntryOrigin ?? cur?.privacyEntryOrigin;
      const stepsBack = Math.max(1, cur?.legalDepth ?? legalDepthRef.current ?? 1);
      if (curLegalPage !== null && curOrigin === 'in_app' && window.history.length > stepsBack) {
        restoreScrollOnLegalCloseRef.current = false;
        if (stepsBack === 1) {
          window.history.back();
        } else {
          window.history.go(-stepsBack);
        }
        return;
      }
    }
    legalDepthRef.current = 0;
    setActiveLegalPage(null);
    setActiveRoomId(null);
    setActiveAcademyChallenge(null);
    setNavigationScrollNonce((n) => n + 1);

    if (target.view === 'campaign') {
      setCampaignSubView(target.subView ?? 'rooms');
      setActiveView('campaign');
      return;
    }
    if (target.view === 'academy') {
      setAcademyResetNonce((n) => n + 1);
      setActiveView('academy');
      return;
    }
    if (target.view === 'dynamic') {
      setDynamicInitialView('library');
      setDynamicOpenLibraryNonce((n) => n + 1);
      setActiveView('dynamic');
      return;
    }
    setActiveView(target.view);
  };

  useLayoutEffect(() => {
    if (navigationScrollNonce > 0) {
      scrollToPageTopImmediate(mainRef.current);
    }
  }, [navigationScrollNonce, activeView, campaignSubView]);

  const navDisplayName = resolveAccountNavDisplayName({
    accountDisplayName,
    user,
  });

  // Keep top-level view, campaign room, and legal pages synchronized with Browser Back/Forward history
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as Partial<AppHistoryState> | null;
      applyingPopStateRef.current = true;
      if (state && typeof state.view === 'string') {
        const nextLegalPage = resolveHistoryLegalPage(state);
        if (nextLegalPage !== null) {
          legalEntryOriginRef.current =
            state.legalEntryOrigin ?? state.privacyEntryOrigin ?? 'in_app';
          legalDepthRef.current =
            typeof state.legalDepth === 'number'
              ? state.legalDepth
              : legalEntryOriginRef.current === 'direct'
                ? 0
                : 1;
        } else {
          legalDepthRef.current = 0;
        }
        setActiveLegalPage(nextLegalPage);
        setActiveView(state.view);
        setCampaignSubView(state.campaignSubView === 'leaderboard' ? 'leaderboard' : 'rooms');
        const nextRoomId =
          typeof state.roomId === 'number' &&
          canAccessCampaignRoom({
            isAuthenticated: Boolean(userUidRef.current),
            roomId: state.roomId,
          })
            ? state.roomId
            : null;
        setActiveRoomId(nextRoomId);
        if (state.view !== 'academy') {
          setActiveAcademyChallenge(null);
        }
        if (nextLegalPage === null && restoreScrollOnLegalCloseRef.current) {
          restoreScrollOnLegalCloseRef.current = false;
          const targetY = preLegalScrollYRef.current;
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: targetY, behavior: 'auto' });
          });
        }
      } else {
        const legalFromUrl = getLegalPageFromLocation(window.location);
        if (legalFromUrl !== null) {
          // Keep the active legal page open and preserve active workspace state on hash-only or direct legal popstate
          setActiveLegalPage(legalFromUrl);
        } else {
          legalDepthRef.current = 0;
          setActiveLegalPage(null);
          setActiveView('home');
          setCampaignSubView('rooms');
          setActiveRoomId(null);
          setActiveAcademyChallenge(null);
        }
      }
      window.setTimeout(() => {
        applyingPopStateRef.current = false;
      }, 0);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    const nextState: AppHistoryState = {
      view: activeView,
      campaignSubView,
      roomId: activeRoomId,
      legalPage: activeLegalPage,
      privacyPolicyOpen: activeLegalPage === 'privacy',
      ...(activeLegalPage !== null
        ? {
            legalEntryOrigin: legalEntryOriginRef.current,
            legalDepth: legalDepthRef.current,
            privacyEntryOrigin: legalEntryOriginRef.current,
          }
        : {}),
    };
    const targetUrl =
      activeLegalPage !== null
        ? getLegalPagePath(activeLegalPage)
        : legalReturnUrlRef.current || '/';
    if (!historyInitializedRef.current) {
      historyInitializedRef.current = true;
      const initialUrl =
        activeLegalPage !== null
          ? `${getLegalPagePath(activeLegalPage)}${
              window.location.hash.startsWith(getLegalSectionHashPrefix(activeLegalPage))
                ? window.location.hash
                : ''
            }`
          : `${window.location.pathname || '/'}${window.location.search || ''}${
              window.location.hash || ''
            }`;
      window.history.replaceState(nextState, '', initialUrl);
      return;
    }
    if (applyingPopStateRef.current) return;
    const cur = window.history.state as AppHistoryState | null;
    if (
      cur &&
      cur.view === nextState.view &&
      cur.campaignSubView === nextState.campaignSubView &&
      cur.roomId === nextState.roomId &&
      resolveHistoryLegalPage(cur) === activeLegalPage
    ) {
      return;
    }
    window.history.pushState(nextState, '', targetUrl);
  }, [activeView, campaignSubView, activeRoomId, activeLegalPage]);

  const updateScopedProgress = (
    targetScope: string,
    updater: (prev: PlayerProgress) => PlayerProgress
  ) => {
    setProgressState((prev) => {
      if (prev.scope !== targetScope || activeScopeRef.current !== targetScope) {
        return prev;
      }
      return {
        scope: targetScope,
        data: updater(prev.data),
      };
    });
  };

  useEffect(() => {
    if (!authReady) return;
    // CRITICAL: only persist when the in-memory progressState matches the current account scope,
    // and for authenticated users ONLY after authoritative server verification succeeds.
    if (progressState.scope !== activeScope) return;
    if (user && (initializingAccount || activeCampaignSync.status !== 'verified')) return;
    saveProgress(progressState.data, user?.uid ?? null);
  }, [authReady, activeScope, progressState, user, initializingAccount, activeCampaignSync.status]);

  // Synchronize account transitions cleanly: abort pending calls, clear previous user state,
  // load strictly the newly active account's server data, and never auto-merge guest progress.
  useEffect(() => {
    if (!authReady) return;

    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;
    const epoch = ++authEpochRef.current;
    const targetUid = user?.uid ?? null;
    const targetScope = getStorageScope(targetUid);
    const previousScope = lastScopeRef.current;
    const scopeChanged = previousScope !== targetScope;
    lastScopeRef.current = targetScope;

    if (scopeChanged) {
      // Immediately clear previous account's UI & transient workspace state
      setActiveRoomId(null);
      setActiveAcademyChallenge(null);
      setAccountModalUid((prev) => (prev && prev === targetUid ? prev : null));
      setDynamicDraft(INITIAL_DYNAMIC_DRAFT);
      setDynamicLibraryQuery(INITIAL_LIBRARY_QUERY);
      setAcademyFilters(INITIAL_ACADEMY_HUB_FILTERS);
      setMigrationError(null);
      setMigrationNotice(null);
      setPendingGuestMigration(null);
      setMigratingGuest(false);
      setPendingFirestoreMirror(null);
      if (!targetUid || previousScope.startsWith('user:')) {
        setPendingSignOutWarnings(null);
      }
      if (targetUid) {
        setSignOutError(null);
      }
      if (!isAdmin) {
        setActiveView((prev) => (prev === 'admin' ? 'home' : prev));
      }
    }

    if (!user || !targetUid) {
      setInitializingAccount(false);
      setCampaignSyncState({ scope: 'guest', status: 'guest', error: null });
      if (scopeChanged) {
        setProgressState({
          scope: 'guest',
          data: reconcilePlayerAchievements(loadProgress(null)).updated,
        });
      }

      return () => {
        controller.abort();
      };
    }

    const cachedOwn = loadCachedProgress(targetUid);
    const hasCachedRecords = hasMeaningfulCampaignProgress(cachedOwn);
    const fallbackProgress: PlayerProgress = cachedOwn
      ? cachedOwn
      : createEmptyProgress(targetUid);

    setInitializingAccount(true);
    setMigrationError(null);
    setCampaignSyncState({
      scope: targetScope,
      status: 'loading',
      error: null,
    });
    // Preserve this account's own cached progress in memory (never overwrite with empty data,
    // and never display another account's progress).
    setProgressState({
      scope: targetScope,
      data: fallbackProgress,
    });

    const syncAccount = async () => {
      try {
        const token = await getFreshTokenRef.current();
        if (controller.signal.aborted || authEpochRef.current !== epoch) return;
        if (!token) {
          throw new Error('Authentication session unavailable.');
        }

        const accountSnapshot = await fetchAccountProgress(token, controller.signal);
        if (controller.signal.aborted || authEpochRef.current !== epoch) return;

        const { progress: serverProgress } = accountSnapshot;
        if (serverProgress.uid !== targetUid) {
          throw new Error('Account identity mismatch.');
        }

        const authoritative = buildAuthoritativeProgress(
          serverProgress,
          cachedOwn?.muted ?? false
        );
        if (serverProgress.roomDrafts) {
          mergeServerCampaignRoomDraftsMap(serverProgress.roomDrafts, targetUid);
        }
        setProgressState({
          scope: targetScope,
          data: authoritative,
        });
        setCampaignSyncState({
          scope: targetScope,
          status: 'verified',
          error: null,
        });
        saveProgress(authoritative, targetUid);

        const candidate = getPendingGuestMigrationCandidate(
          targetUid,
          Boolean(serverProgress.migratedLocalAt)
        );
        if (candidate) {
          setPendingGuestMigration(candidate);
        }

        // Mirror verified server progress downward to Firestore client documents.
        // Profile info is safe before acceptance; gameplay progress writes are deferred
        // until server-confirmed legal acceptance satisfies Firestore rules.
        if (user.emailVerified) {
          await syncUserProfileToFirestore(user, authoritative.callsign).catch(() => {});
          if (controller.signal.aborted || authEpochRef.current !== epoch) return;
          if (eligibilityAcknowledgedRef.current) {
            await syncCampaignSummaryToFirestore(user, {
              readIntelIds: authoritative.readIntelIds,
              unlockedAchievements: authoritative.unlockedAchievements,
              muted: authoritative.muted,
            }).catch(() => {});
            for (const rec of Object.values(authoritative.completedRooms)) {
              if (controller.signal.aborted || authEpochRef.current !== epoch) return;
              if (rec.verified === true) {
                await syncRoomCompletionToFirestore(user, rec).catch(() => {});
              }
            }
          } else {
            setPendingFirestoreMirror({
              uid: targetUid,
              progress: authoritative,
            });
          }
        }
      } catch (err) {
        if (!controller.signal.aborted && authEpochRef.current === epoch) {
          if (isAbortError(err) && !isTimeoutError(err)) {
            return;
          }
          if (hasCachedRecords && cachedOwn) {
            setProgressState({
              scope: targetScope,
              data: cachedOwn,
            });
            setCampaignSyncState({
              scope: targetScope,
              status: 'cached_readonly',
              error: CACHED_PROGRESS_SYNC_WARNING,
            });
          } else {
            setCampaignSyncState({
              scope: targetScope,
              status: 'error_no_cache',
              error: UNAVAILABLE_NO_CACHE_ERROR,
            });
          }
        }
      } finally {
        if (!controller.signal.aborted && authEpochRef.current === epoch) {
          setInitializingAccount(false);
        }
      }
    };

    void syncAccount();
    return () => {
      controller.abort();
    };
  }, [authReady, user?.uid, accountSyncNonce]);

  // Automatically reconcile Campaign progress when browser connectivity is restored.
  useEffect(() => {
    if (!authReady || !user || typeof window === 'undefined') return;
    const handleOnline = () => {
      const current = campaignSyncRef.current;
      if (
        current.scope === activeScopeRef.current &&
        (current.status === 'cached_readonly' || current.status === 'error_no_cache')
      ) {
        setAccountSyncNonce((n) => n + 1);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [authReady, user?.uid]);

  // Phase 1.6: Verify server-authoritative Terms & 18+ eligibility on startup and auth scope changes.
  useEffect(() => {
    if (!authReady) return;
    const targetUid = user?.uid ?? null;
    const targetScope = getStorageScope(targetUid);
    const controller = new AbortController();

    setAgeConfirmed(false);
    setTermsAccepted(false);
    setEligibilitySubmitting(false);
    setEligibilitySubmitError(null);
    if (!targetUid) {
      setPendingFirestoreMirror(null);
    }
    setEligibilityState({
      scope: targetScope,
      status: 'checking',
      error: null,
      reacceptanceNotice: null,
      requiredTermsVersion: CURRENT_TERMS_VERSION,
      requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
    });

    const verifyEligibility = async () => {
      try {
        let idToken: string | null = null;
        if (targetUid) {
          idToken = await getFreshTokenRef.current();
          if (controller.signal.aborted || activeScopeRef.current !== targetScope) return;
          if (!idToken) {
            throw new Error('Authentication session unavailable. Please retry or sign in again.');
          }
        }

        const status = await fetchServerEligibilityStatus(idToken, controller.signal);
        if (controller.signal.aborted || activeScopeRef.current !== targetScope) return;

        if (status.eligible) {
          setEligibilityState({
            scope: targetScope,
            status: 'accepted',
            error: null,
            reacceptanceNotice: null,
            requiredTermsVersion: status.requiredTermsVersion,
            requiredPrivacyVersion: status.requiredPrivacyVersion,
          });
          return;
        }

        const notice =
          status.reason === 'outdated_policy' || status.requiresReacceptance
            ? 'Our Terms of Use or Privacy Policy has been updated. Please review and confirm the latest version to continue.'
            : status.reason === 'expired_guest_token'
              ? 'Your previous guest session confirmation has expired. Please confirm again to continue.'
              : null;

        setEligibilityState({
          scope: targetScope,
          status: 'required',
          error: null,
          reacceptanceNotice: notice,
          requiredTermsVersion: status.requiredTermsVersion,
          requiredPrivacyVersion: status.requiredPrivacyVersion,
        });
      } catch (err) {
        if (controller.signal.aborted || activeScopeRef.current !== targetScope) return;
        if (isAbortError(err) && !isTimeoutError(err)) return;
        setEligibilityState({
          scope: targetScope,
          status: 'error',
          error:
            err instanceof Error
              ? err.message
              : 'Unable to verify Terms and age eligibility right now. Please try again.',
          reacceptanceNotice: null,
          requiredTermsVersion: CURRENT_TERMS_VERSION,
          requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
        });
      }
    };

    void verifyEligibility();
    return () => {
      controller.abort();
    };
  }, [authReady, user?.uid, eligibilityCheckNonce]);

  // Phase 1.6: Immediately enforce the eligibility screen if any protected API returns 403 eligibility_required mid-session.
  useEffect(() => {
    return onEligibilityRequired((payload) => {
      const targetScope = activeScopeRef.current;
      setAgeConfirmed(false);
      setTermsAccepted(false);
      setEligibilitySubmitting(false);
      setEligibilitySubmitError(null);
      setEligibilityState({
        scope: targetScope,
        status: 'required',
        error: null,
        reacceptanceNotice:
          payload.reason === 'outdated_policy' || payload.requiresReacceptance
            ? 'Our Terms of Use or Privacy Policy has been updated. Please review and confirm the latest version to continue.'
            : payload.reason === 'expired_guest_token'
              ? 'Your guest session confirmation expired. Please confirm again to continue.'
              : payload.error,
        requiredTermsVersion: payload.requiredTermsVersion || CURRENT_TERMS_VERSION,
        requiredPrivacyVersion: payload.requiredPrivacyVersion || CURRENT_PRIVACY_VERSION,
      });
    });
  }, []);

  // Clear post-deletion confirmation banner once the user signs into a new account
  useEffect(() => {
    if (user) {
      setAccountDeletedNotice(null);
    }
  }, [user]);

  // Synchronously abort in-flight account syncs and clear transient workspace state on sign-out
  useEffect(() => {
    return subscribeAccountSignOut((event) => {
      authEpochRef.current += 1;
      syncAbortRef.current?.abort();
      syncAbortRef.current = null;
      setPendingFirestoreMirror(null);
      setPendingSignOutWarnings(null);
      setActiveRoomId(null);
      setActiveAcademyChallenge(null);
      setAccountModalUid(null);
      setDynamicDraft(INITIAL_DYNAMIC_DRAFT);
      setDynamicLibraryQuery(INITIAL_LIBRARY_QUERY);
      setAcademyFilters(INITIAL_ACADEMY_HUB_FILTERS);
      setMigrationError(null);
      setMigrationNotice(null);
      setPendingGuestMigration(null);
      setMigratingGuest(false);
      setActiveView((prev) =>
        event.reason === 'account_deleted' || prev === 'admin' ? 'home' : prev
      );
    });
  }, []);

  const handleAccountDeleted = async (deletedUid: string, epochAtStart?: number) => {
    const result = completeDeletedAccountSignOut
      ? await completeDeletedAccountSignOut(deletedUid, epochAtStart)
      : { skippedStale: false, signOutOk: true, localCleanupOk: true };

    if (result.skippedStale) {
      return;
    }

    setAccountModalUid(null);
    setAuthModalOpen(false);
    setFeedbackModalKind(null);
    setActiveLegalPage(null);
    setActiveRoomId(null);
    setActiveAcademyChallenge(null);
    setPendingGuestMigration(null);
    setActiveView('home');
    setAccountDeletedNotice(ACCOUNT_DELETION_COMPLETED_MESSAGE);
    if (!result.signOutOk || !result.localCleanupOk) {
      setSignOutError(
        result.warning ??
          'Your account was permanently deleted on our servers, but local browser cleanup did not finish cleanly. Refresh or clear site data if you are on a shared device.'
      );
    } else {
      setSignOutError(null);
    }
    scrollToPageTopImmediate();
  };

  const executeSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError(null);
    setPendingSignOutWarnings(null);
    try {
      await signOutUser();
    } catch (err) {
      setSignOutError(
        err instanceof Error
          ? err.message
          : 'Sign-out did not complete cleanly. Please try again or clear browser site data on shared devices.'
      );
    } finally {
      setSigningOut(false);
    }
  };

  const handleRequestSignOut = async () => {
    const warnings = getPendingSignOutWarnings(user?.uid ?? null);
    if (warnings.length > 0) {
      setPendingSignOutWarnings(warnings);
      return;
    }
    await executeSignOut();
  };

  // Phase 1.6: Flush deferred Firestore gameplay mirror writes ONLY after server-confirmed acceptance.
  useEffect(() => {
    if (!eligibilityAcknowledged || !user || !user.emailVerified || !pendingFirestoreMirror) {
      return;
    }
    if (pendingFirestoreMirror.uid !== user.uid) return;

    const toMirror = pendingFirestoreMirror.progress;
    const mirrorUid = user.uid;
    setPendingFirestoreMirror(null);

    void (async () => {
      if (userUidRef.current !== mirrorUid || !isUidStorageWriteAllowed(mirrorUid)) return;
      await syncCampaignSummaryToFirestore(user, {
        readIntelIds: toMirror.readIntelIds,
        unlockedAchievements: toMirror.unlockedAchievements,
        muted: toMirror.muted,
      }).catch(() => {});
      for (const rec of Object.values(toMirror.completedRooms)) {
        if (userUidRef.current !== mirrorUid || !isUidStorageWriteAllowed(mirrorUid)) return;
        if (rec.verified === true) {
          await syncRoomCompletionToFirestore(user, rec).catch(() => {});
        }
      }
    })();
  }, [eligibilityAcknowledged, user, pendingFirestoreMirror]);

  const handleApproveGuestMigration = async () => {
    if (!user || !pendingGuestMigration || migratingGuest) return;
    const candidate = pendingGuestMigration;
    const targetUid = user.uid;
    const targetScope = getStorageScope(targetUid);
    const epoch = authEpochRef.current;

    setMigratingGuest(true);
    setMigrationError(null);
    setMigrationNotice(null);

    try {
      const token = await getFreshTokenRef.current();
      if (authEpochRef.current !== epoch || !token) return;

      const migrated = await migrateLocalProgressToServer(candidate.progress, token, {
        guestSnapshotId: candidate.snapshotId,
      });
      if (authEpochRef.current !== epoch) return;

      const authoritative = buildAuthoritativeProgress(migrated.progress, progress.muted);
      setProgressState({
        scope: targetScope,
        data: authoritative,
      });
      saveProgress(authoritative, targetUid);
      markGuestSnapshotClaimed(candidate.snapshotId, targetUid);
      setPendingGuestMigration(null);

      setMigrationNotice(
        migrated.importedRoomsCount > 0
          ? `Imported ${migrated.importedRoomsCount} unranked guest room record${
              migrated.importedRoomsCount > 1 ? 's' : ''
            } into your account.`
          : 'Imported guest intel progress into your account.'
      );

      if (user.emailVerified) {
        void syncUserProfileToFirestore(user, authoritative.callsign).catch(() => {});
        void syncCampaignSummaryToFirestore(user, {
          readIntelIds: authoritative.readIntelIds,
          unlockedAchievements: authoritative.unlockedAchievements,
          muted: authoritative.muted,
        }).catch(() => {});
      }
    } catch (err) {
      if (authEpochRef.current !== epoch) return;
      if (err instanceof CampaignApiError && err.status === 409) {
        markGuestSnapshotClaimed(candidate.snapshotId, 'claimed_other_account');
        setPendingGuestMigration(null);
        setMigrationError(
          'This guest progress snapshot has already been imported by another account and cannot be reused.'
        );
      } else {
        setMigrationError(
          err instanceof Error
            ? err.message
            : 'Unable to import guest progress right now. Please try again.'
        );
      }
    } finally {
      if (authEpochRef.current === epoch) {
        setMigratingGuest(false);
      }
    }
  };

  const handleDismissGuestMigration = () => {
    if (!user || !pendingGuestMigration || migratingGuest) return;
    markGuestSnapshotDismissed(pendingGuestMigration.snapshotId, user.uid);
    setPendingGuestMigration(null);
  };

  const highestUnlockedRoom = (() => {
    const maxAccessible = getCampaignAccessibleRoomLimit({
      isAuthenticated: Boolean(user),
      totalRooms: ROOMS.length,
    });
    for (let i = 1; i <= maxAccessible; i++) {
      const rec = progress.completedRooms[i];
      const completedForMode = user ? rec?.verified === true : Boolean(rec);
      if (!completedForMode) return i;
    }
    return maxAccessible;
  })();

  const handleMarkIntelRead = (intelId: string) => {
    const scopeAtCall = activeScope;
    const epochAtCall = authEpochRef.current;
    const opUser = user;
    if (opUser && campaignSyncRef.current.status !== 'verified') return;

    updateScopedProgress(scopeAtCall, (prev) => {
      if (prev.readIntelIds.includes(intelId)) return prev;
      const draft: PlayerProgress = {
        ...prev,
        readIntelIds: [...prev.readIntelIds, intelId],
      };
      const { updated } = reconcilePlayerAchievements(draft);

      if (opUser) {
        void (async () => {
          const token = await getFreshTokenRef.current();
          if (authEpochRef.current !== epochAtCall || activeScopeRef.current !== scopeAtCall) return;
          if (token) {
            await markServerIntelRead(intelId, token).catch(() => {});
          }
          if (opUser.emailVerified && authEpochRef.current === epochAtCall) {
            await syncCampaignSummaryToFirestore(opUser, {
              readIntelIds: updated.readIntelIds,
              unlockedAchievements: updated.unlockedAchievements,
              muted: updated.muted,
            }).catch(() => {});
          }
        })();
      }

      return updated;
    });
  };

  const handleCompleteRoom = (result: RoomCompletionCallbackPayload): string[] => {
    const scopeAtCall = activeScope;
    const epochAtCall = authEpochRef.current;
    const opUser = user;

    const serverProgress =
      result.serverVerified?.progress ?? result.serverProgressOverride;

    if (opUser && !serverProgress && campaignSyncRef.current.status !== 'verified') {
      return [];
    }

    if (serverProgress) {
      if (opUser && serverProgress.uid !== opUser.uid) {
        return [];
      }
      const outcome =
        result.outcome ??
        serverProgress.completedRooms[result.roomId]?.outcome ??
        (result.score === 0 ? 'unsuccessful' : 'solved');

      const reconciled = reconcilePlayerAchievements(
        {
          ...progress,
          callsign: serverProgress.callsign || progress.callsign,
          completedRooms: { ...serverProgress.completedRooms },
          unlockedAchievements: [...serverProgress.unlockedAchievements],
          readIntelIds: [...serverProgress.readIntelIds],
          leaderboardHidden: serverProgress.leaderboardHidden === true,
        },
        {
          roomId: result.roomId,
          elapsedSeconds: result.elapsedSeconds,
          hintsUsed: result.hintsUsed,
          mistakes: result.mistakes,
          outcome,
        }
      );

      const serverNewlyUnlocked = result.serverVerified?.newlyUnlocked ?? [];
      const serverTitles = achievementIdsToTitles(
        serverNewlyUnlocked.length > 0 ? serverNewlyUnlocked : reconciled.newlyUnlockedIds
      );

      updateScopedProgress(scopeAtCall, (prev) =>
        reconcilePlayerAchievements(
          {
            ...prev,
            callsign: serverProgress.callsign || prev.callsign,
            completedRooms: { ...serverProgress.completedRooms },
            unlockedAchievements: Array.from(
              new Set([...serverProgress.unlockedAchievements, ...reconciled.updated.unlockedAchievements])
            ),
            readIntelIds: [...serverProgress.readIntelIds],
            leaderboardHidden: serverProgress.leaderboardHidden === true,
          },
          {
            roomId: result.roomId,
            elapsedSeconds: result.elapsedSeconds,
            hintsUsed: result.hintsUsed,
            mistakes: result.mistakes,
            outcome,
          }
        ).updated
      );

      const nextRecord = serverProgress.completedRooms[result.roomId];
      if (opUser && opUser.emailVerified && nextRecord && nextRecord.verified === true) {
        void syncRoomCompletionToFirestore(opUser, nextRecord).catch(() => {});
        void syncCampaignSummaryToFirestore(opUser, {
          readIntelIds: reconciled.updated.readIntelIds,
          unlockedAchievements: reconciled.updated.unlockedAchievements,
          muted: progress.muted,
        }).catch(() => {});
      }
      return serverTitles;
    }

    const outcome = result.outcome ?? (result.score === 0 ? 'unsuccessful' : 'solved');
    const evaluatedAttempts =
      typeof result.evaluatedAttempts === 'number'
        ? result.evaluatedAttempts
        : outcome === 'solved'
        ? Math.min(3, Math.max(1, result.mistakes + 1))
        : Math.min(3, Math.max(0, result.mistakes));

    const existing = progress.completedRooms[result.roomId];
    // Finalized competitive room outcomes are immutable once recorded
    const nextRecord: RoomCompletionRecord = existing
      ? existing
      : {
          roomId: result.roomId,
          bestScore: outcome === 'unsuccessful' ? 0 : result.score,
          bestTimeSeconds: result.elapsedSeconds ?? 1,
          hintsUsed: result.hintsUsed,
          attempts: 1,
          evaluatedAttempts,
          outcome,
          firstAttemptSuccess: outcome === 'solved' && evaluatedAttempts === 1,
          forfeited: outcome === 'unsuccessful' ? Boolean(result.forfeited) : false,
          completedAt: new Date().toISOString(),
          verified: false,
          ...(result.solutionProof ? { solutionProof: result.solutionProof } : {}),
        };

    const previewDraft: PlayerProgress = {
      ...progress,
      completedRooms: {
        ...progress.completedRooms,
        [result.roomId]: nextRecord,
      },
    };
    const { newlyUnlockedTitles } = reconcilePlayerAchievements(previewDraft, {
      roomId: result.roomId,
      elapsedSeconds: result.elapsedSeconds,
      hintsUsed: result.hintsUsed,
      mistakes: result.mistakes,
      outcome,
    });

    updateScopedProgress(scopeAtCall, (prev) => {
      const prevRec = prev.completedRooms[result.roomId];
      const immutableRec = prevRec ?? nextRecord;
      return reconcilePlayerAchievements(
        {
          ...prev,
          completedRooms: {
            ...prev.completedRooms,
            [result.roomId]: immutableRec,
          },
        },
        {
          roomId: result.roomId,
          elapsedSeconds: result.elapsedSeconds,
          hintsUsed: result.hintsUsed,
          mistakes: result.mistakes,
          outcome,
        }
      ).updated;
    });

    return newlyUnlockedTitles;
  };

  const handleLaunchRoom = (roomId: number, mode: CampaignRoomLaunchMode = 'play') => {
    if (!canAccessCampaignRoom({ isAuthenticated: Boolean(user), roomId })) {
      openSignUpModal();
      return;
    }
    if (user && activeCampaignSync.status === 'error_no_cache') {
      return;
    }
    const isUnlocked =
      roomId === 1 ||
      (user
        ? progress.completedRooms[roomId - 1]?.verified === true ||
          progress.completedRooms[roomId]?.verified === true
        : Boolean(progress.completedRooms[roomId - 1]) ||
          Boolean(progress.completedRooms[roomId]));
    if (!isUnlocked) return;
    if (user && activeCampaignSync.status === 'cached_readonly') {
      const hasCachedRecord = progress.completedRooms[roomId]?.verified === true;
      const safeMode: CampaignRoomLaunchMode = hasCachedRecord ? 'review' : mode;
      setActiveRoomLaunchMode(safeMode);
      setActiveRoomLaunchNonce((n) => n + 1);
      setActiveRoomId(roomId);
      return;
    }
    setActiveRoomLaunchMode(mode);
    setActiveRoomLaunchNonce((n) => n + 1);
    setActiveRoomId(roomId);
  };

  const activeRoom =
    activeView === 'campaign' &&
    activeRoomId &&
    canAccessCampaignRoom({ isAuthenticated: Boolean(user), roomId: activeRoomId })
      ? ROOMS.find((r) => r.id === activeRoomId) ?? null
      : null;

  const feedbackContext: FeedbackContextInfo = useMemo(() => {
    if (activeLegalPage === 'privacy') {
      return {
        currentPage: 'Privacy Policy',
        mode: 'Home',
        roomOrChallengeId: 'None',
      };
    }
    if (activeLegalPage === 'terms') {
      return {
        currentPage: 'Terms of Service',
        mode: 'Home',
        roomOrChallengeId: 'None',
      };
    }
    if (activeRoom) {
      const paddedId = String(activeRoom.id).padStart(2, '0');
      return {
        currentPage: `Campaign Room ${paddedId} — ${activeRoom.title}`,
        mode: 'Campaign Mode',
        roomOrChallengeId: `room-${paddedId}`,
      };
    }
    if (activeView === 'campaign') {
      const currentPage =
        campaignSubView === 'leaderboard' ? 'Campaign Leaderboard' : 'Campaign Rooms';
      return {
        currentPage,
        mode: 'Campaign Mode',
        roomOrChallengeId: 'None',
      };
    }
    if (activeView === 'academy') {
      if (activeAcademyChallenge) {
        return {
          currentPage: `Training Academy — ${activeAcademyChallenge.topicTitle} (${activeAcademyChallenge.difficulty})`,
          mode: 'Training Academy',
          roomOrChallengeId: activeAcademyChallenge.incidentId || activeAcademyChallenge.challengeId,
        };
      }
      return {
        currentPage: 'Training Academy Hub',
        mode: 'Training Academy',
        roomOrChallengeId: 'None',
      };
    }
    if (activeView === 'dynamic') {
      if (dynamicDraft.challenge) {
        const publicId =
          dynamicDraft.challenge.incidentId ||
          dynamicDraft.challenge.challengeId ||
          'Active Dynamic Challenge';
        return {
          currentPage: `Dynamic Challenge — ${dynamicDraft.challenge.domain} (${dynamicDraft.challenge.difficulty})`,
          mode: 'Dynamic Challenge Mode',
          roomOrChallengeId: publicId,
        };
      }
      return {
        currentPage: 'Dynamic Challenge Setup',
        mode: 'Dynamic Challenge Mode',
        roomOrChallengeId: 'None',
      };
    }
    if (!eligibilityAcknowledged) {
      return {
        currentPage: 'Terms & Age Eligibility',
        mode: 'Home',
        roomOrChallengeId: 'None',
      };
    }
    return {
      currentPage: 'Home',
      mode: 'Home',
      roomOrChallengeId: 'None',
    };
  }, [
    activeAcademyChallenge,
    activeLegalPage,
    activeRoom,
    activeView,
    campaignSubView,
    dynamicDraft.challenge?.challengeId,
    dynamicDraft.challenge?.difficulty,
    dynamicDraft.challenge?.domain,
    dynamicDraft.challenge?.incidentId,
    eligibilityAcknowledged,
  ]);

  const legalReturnLabel = activeRoom
    ? `Room ${String(activeRoom.id).padStart(2, '0')}`
    : activeView === 'campaign'
      ? campaignSubView === 'leaderboard'
        ? 'Leaderboard'
        : 'Campaign'
      : activeView === 'academy'
        ? activeAcademyChallenge
          ? 'Academy Challenge'
          : 'Training Academy'
        : activeView === 'dynamic'
          ? 'Dynamic Challenge'
          : activeView === 'admin'
            ? 'Admin Activity'
            : 'Home';

  useEffect(() => {
    if (activeView !== 'dynamic') {
      setDynamicDraft((prev) => {
        const evalDone = Boolean(
          prev.evaluation &&
            (prev.evaluation.completed ||
              prev.evaluation.gaveUp ||
              prev.evaluation.canRetry === false)
        );
        if (prev.challenge && evalDone && !prev.isReviewMode) {
          return { ...prev, isReviewMode: true };
        }
        return prev;
      });
    }
  }, [activeView]);

  return (
    <AiAssistantProvider onRequestSignIn={openAuthModal} enabled={eligibilityAcknowledged}>
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800/80 transition-colors">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => navigateToMode({ view: 'home' })}
            className="inline-flex items-center gap-2 text-lg sm:text-xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Shield className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            <span>Breachroom</span>
          </button>

          {eligibilityAcknowledged && (
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <button
              type="button"
              onClick={() => navigateToMode({ view: 'home' })}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'home'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => navigateToMode({ view: 'campaign', subView: 'rooms' })}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'rooms'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Campaign
            </button>
            <button
              type="button"
              onClick={() => navigateToMode({ view: 'academy' })}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'academy'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Academy
            </button>
            <button
              type="button"
              onClick={() => navigateToMode({ view: 'dynamic' })}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'dynamic'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Dynamic Challenge
            </button>
            <button
              type="button"
              onClick={() => navigateToMode({ view: 'campaign', subView: 'leaderboard' })}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'leaderboard'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Leaderboard
            </button>
            {isAdmin && (
              <button
                type="button"
                data-testid="nav-admin-activity"
                onClick={() => navigateToMode({ view: 'admin' })}
                className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                  activeView === 'admin'
                    ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                    : ''
                }`}
              >
                Activity
              </button>
            )}
          </nav>
          )}

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {eligibilityAcknowledged && activeView !== 'home' && (
              <button
                type="button"
                onClick={() => navigateToMode({ view: 'home' })}
                className="md:hidden px-3 py-1.5 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </button>
            )}

            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="global-sound-toggle"
                onClick={() => {
                  const willUnmute = muted;
                  toggleMuted();
                  if (willUnmute) {
                    soundFX.click();
                  }
                }}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                aria-pressed={muted}
                title={muted ? 'Unmute audio' : 'Mute audio'}
                className={`inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] rounded-lg border transition-colors shrink-0 ${
                  muted
                    ? 'bg-slate-100 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                    : 'bg-slate-100 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700/80 text-sky-700 dark:text-sky-400 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {muted ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                data-testid="global-theme-toggle"
                onClick={() => {
                  soundFX.click();
                  toggleTheme();
                }}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                aria-pressed={theme === 'light'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 rounded-lg transition-colors shrink-0"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4 text-sky-700" aria-hidden="true" />
                )}
              </button>
            </div>

            {user ? (
              <div className="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    openAccountModal();
                  }}
                  aria-label={`Account profile: ${navDisplayName}`}
                  title={user.email ? `${navDisplayName} (${user.email})` : navDisplayName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline max-w-[140px] truncate">
                    {navDisplayName}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => {
                    soundFX.click();
                    void handleRequestSignOut();
                  }}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-lg transition-colors shrink-0 disabled:opacity-60"
                >
                  <LogOut className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  openAuthModal();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main ref={mainRef} className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-7">
        {accountDeletedNotice && (
          <StatusBanner
            tone="success"
            role="status"
            className="mb-4"
            actions={
              <button
                type="button"
                onClick={() => setAccountDeletedNotice(null)}
                className="text-emerald-800 dark:text-emerald-200 hover:underline font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            }
          >
            <span data-testid="account-deleted-confirmation-banner">{accountDeletedNotice}</span>
          </StatusBanner>
        )}
        {signOutError && (
          <StatusBanner
            tone="error"
            role="alert"
            className="mb-4"
            actions={
              <button
                type="button"
                onClick={() => setSignOutError(null)}
                className="text-rose-800 dark:text-rose-200 hover:underline font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            }
          >
            <span data-testid="signout-error-banner">{signOutError}</span>
          </StatusBanner>
        )}
        {activeLegalPage === 'privacy' && (
          <Suspense fallback={<LoadingStateCard title="Loading Privacy Policy..." />}>
            <PrivacyPolicyView onBack={closeLegalPage} returnLabel={legalReturnLabel} />
          </Suspense>
        )}
        {activeLegalPage === 'terms' && (
          <Suspense fallback={<LoadingStateCard title="Loading Terms of Service..." />}>
            <TermsOfServiceView
              onBack={closeLegalPage}
              returnLabel={legalReturnLabel}
              onOpenPrivacyPolicy={openPrivacyPolicy}
            />
          </Suspense>
        )}
        <div
          className={activeLegalPage !== null ? 'hidden' : undefined}
          aria-hidden={activeLegalPage !== null || undefined}
        >
        {activeEligibility.status === 'checking' ? (
          <div data-testid="eligibility-checking-screen" className="max-w-xl mx-auto py-4 sm:py-10">
            <LoadingStateCard
              title="Verifying eligibility status..."
              description="Checking your Terms of Use and Privacy Policy confirmation before opening Breachroom."
            />
          </div>
        ) : activeEligibility.status === 'error' ? (
          <section
            role="alert"
            data-testid="eligibility-error-screen"
            className="max-w-xl mx-auto my-8 rounded-xl border border-rose-300 dark:border-rose-800/70 bg-white dark:bg-slate-900/80 p-6 text-center space-y-4"
          >
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Unable to Verify Eligibility
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {activeEligibility.error ||
                'Unable to verify your Terms of Use and age eligibility status right now. Please try again.'}
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                data-testid="eligibility-retry-btn"
                onClick={() => {
                  soundFX.click();
                  setEligibilityCheckNonce((n) => n + 1);
                }}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 transition-colors cursor-pointer"
              >
                Retry Verification
              </button>
            </div>
          </section>
        ) : !eligibilityAcknowledged ? (
          <TermsEligibilityView
            ageConfirmed={ageConfirmed}
            onAgeConfirmedChange={setAgeConfirmed}
            termsAccepted={termsAccepted}
            onTermsAcceptedChange={setTermsAccepted}
            onContinue={() => void handleContinueEligibility()}
            onOpenTermsOfService={openTermsOfService}
            onOpenPrivacyPolicy={openPrivacyPolicy}
            accountEmail={user?.email ?? null}
            isSubmitting={eligibilitySubmitting}
            errorMessage={eligibilitySubmitError}
            reacceptanceNotice={activeEligibility.reacceptanceNotice}
          />
        ) : (
        <>
        {user && activeCampaignSync.error && !initializingAccount && (
          <StatusBanner
            tone={isCampaignUnavailable ? 'error' : 'warning'}
            role="alert"
            className="mb-4"
            actions={
              <button
                type="button"
                data-testid="campaign-sync-retry-btn"
                onClick={() => {
                  soundFX.click();
                  setAccountSyncNonce((n) => n + 1);
                }}
                className="text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 font-semibold shrink-0 cursor-pointer"
              >
                Retry
              </button>
            }
          >
            {activeCampaignSync.error}
          </StatusBanner>
        )}

        {migrationError && (
          <StatusBanner
            tone="warning"
            className="mb-4"
            actions={
              <>
                {user && (
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setMigrationError(null);
                      setAccountSyncNonce((n) => n + 1);
                    }}
                    className="text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 font-semibold shrink-0"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMigrationError(null)}
                  className="text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100 font-semibold shrink-0"
                >
                  Dismiss
                </button>
              </>
            }
          >
            {migrationError}
          </StatusBanner>
        )}

        {migrationNotice && (
          <StatusBanner
            tone="success"
            className="mb-4"
            actions={
              <button
                type="button"
                onClick={() => setMigrationNotice(null)}
                className="text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-emerald-100 font-semibold shrink-0"
              >
                Dismiss
              </button>
            }
          >
            {migrationNotice}
          </StatusBanner>
        )}

        {user && !initializingAccount && pendingGuestMigration && (
          <StatusBanner
            tone="info"
            role="region"
            ariaLabel="Guest Progress Import Option"
            className="mb-4"
            icon={<Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />}
            title={`Unclaimed guest browser progress detected (${
              pendingGuestMigration.roomCount > 0
                ? `${pendingGuestMigration.roomCount} room${
                    pendingGuestMigration.roomCount > 1 ? 's' : ''
                  }`
                : `${pendingGuestMigration.intelCount} intel brief${
                    pendingGuestMigration.intelCount > 1 ? 's' : ''
                  }`
            })`}
            actions={
              <>
                <button
                  type="button"
                  disabled={migratingGuest}
                  onClick={() => void handleApproveGuestMigration()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                >
                  {migratingGuest ? 'Importing...' : 'Import Guest Progress'}
                </button>
                <button
                  type="button"
                  disabled={migratingGuest}
                  onClick={handleDismissGuestMigration}
                  className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  Start Fresh
                </button>
              </>
            }
          >
            Import this guest practice history into your account as unranked records (official leaderboard standing still requires verified rooms completed while signed in), or start fresh with zero progress.
          </StatusBanner>
        )}

        {user && initializingAccount ? (
          <LoadingStateCard
            title="Initializing account workspace..."
            description={`Loading isolated campaign records and practice statistics for ${user.email || 'your account'}.`}
          />
        ) : activeRoom ? (
          <Suspense fallback={<LoadingStateCard title={`Loading Room ${String(activeRoom.id).padStart(2, '0')}...`} />}>
            <RoomWorkspace
              key={`room-${activeRoom.id}:${user?.uid ?? 'guest'}:${activeRoomLaunchMode}:${activeRoomLaunchNonce}`}
              room={activeRoom}
              callsign={progress.callsign}
              muted={muted}
              onBack={() => setActiveRoomId(null)}
              onBackHome={() => navigateToMode({ view: 'home' }, { playSound: false })}
              onReadIntel={handleMarkIntelRead}
              onCompleteRoom={handleCompleteRoom}
              onGoNextRoom={(nextId) => handleLaunchRoom(nextId, 'play')}
              onOpenLeaderboard={() => {
                setActiveRoomId(null);
                setCampaignSubView('leaderboard');
              }}
              existingCompletion={progress.completedRooms[activeRoom.id] ?? null}
              isRoomCompletedPreviously={Boolean(progress.completedRooms[activeRoom.id])}
              launchMode={activeRoomLaunchMode}
              progressReadOnly={isCampaignReadOnly}
              onRequestSignIn={openSignUpModal}
              cloudSyncStatus={campaignCloudSyncStatus}
              cloudSyncError={activeCampaignSync.error}
              cloudSyncTitle={campaignCloudSyncTitle}
              onRetryCloudSync={handleRetryCampaignSync}
            />
          </Suspense>
        ) : activeView === 'campaign' && isCampaignUnavailable ? (
          <div className="space-y-5">
            <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800/80">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      navigateToMode({ view: 'home' }, { playSound: false });
                    }}
                    className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Home
                  </button>
                </div>

                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                  Campaign Mode · Prove Your Skills
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  10 Sequential Standardized Rooms · Max 3 Attempts per Room · Untimed · Official Verified Rankings
                </p>
              </div>

              <div className="flex flex-wrap items-center sm:justify-end gap-2 shrink-0">
                {user && (
                  <CloudSyncIndicator
                    variant="badge"
                    status={campaignCloudSyncStatus}
                    error={activeCampaignSync.error}
                    title={campaignCloudSyncTitle}
                    onRetry={handleRetryCampaignSync}
                  />
                )}
              </div>
            </header>

            <section
              role="alert"
              data-testid="campaign-progress-unavailable"
              className="max-w-xl mx-auto my-8 rounded-xl border border-rose-300 dark:border-rose-800/70 bg-white dark:bg-slate-900/80 p-6 text-center space-y-4"
            >
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                Campaign Progress Unavailable
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {activeCampaignSync.error || UNAVAILABLE_NO_CACHE_ERROR}
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleRetryCampaignSync}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => navigateToMode({ view: 'home' })}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Back to Home
                </button>
              </div>
            </section>
          </div>
        ) : activeView === 'campaign' ? (
          <Suspense fallback={<LoadingStateCard title="Loading Campaign Mode..." />}>
            <CampaignModeView
              key={`campaign:${user?.uid ?? 'guest'}`}
              progress={progress}
              progressReadOnly={isCampaignReadOnly}
              subView={campaignSubView}
              onChangeSubView={setCampaignSubView}
              difficultyFilter={difficultyFilter}
              onChangeDifficultyFilter={setDifficultyFilter}
              highestUnlockedRoom={highestUnlockedRoom}
              onLaunchRoom={handleLaunchRoom}
              onUpdateCallsign={(callsign) => {
                if (user && activeCampaignSync.status !== 'verified') return;
                updateScopedProgress(activeScope, (prev) => ({ ...prev, callsign }));
              }}
              onLeaderboardPrivacyChange={(leaderboardHidden, callsign) => {
                if (user && activeCampaignSync.status !== 'verified') return;
                updateScopedProgress(activeScope, (prev) => ({
                  ...prev,
                  leaderboardHidden,
                  ...(callsign !== undefined ? { callsign } : {}),
                }));
              }}
              onBackHome={() => navigateToMode({ view: 'home' }, { playSound: false })}
              onRequestSignIn={openSignUpModal}
              scrollResetNonce={navigationScrollNonce}
              cloudSyncStatus={campaignCloudSyncStatus}
              cloudSyncError={activeCampaignSync.error}
              cloudSyncTitle={campaignCloudSyncTitle}
              onRetryCloudSync={handleRetryCampaignSync}
            />
          </Suspense>
        ) : activeView === 'academy' ? (
          <Suspense fallback={<LoadingStateCard title="Loading Training Academy..." />}>
            <AcademyHubView
              key={`academy:${user?.uid ?? 'guest'}`}
              muted={muted}
              onBackHome={() => navigateToMode({ view: 'home' }, { playSound: false })}
              onRequestSignIn={openSignUpModal}
              onActiveChallengeChange={setActiveAcademyChallenge}
              resetHubNonce={academyResetNonce}
              scrollResetNonce={navigationScrollNonce}
              filters={academyFilters}
              onFiltersChange={setAcademyFilters}
            />
          </Suspense>
        ) : activeView === 'dynamic' ? (
          <Suspense fallback={<LoadingStateCard title="Loading Dynamic Challenge Mode..." />}>
            <DynamicChallengeWorkspace
              key={`dynamic:${user?.uid ?? 'guest'}`}
              muted={muted}
              onBackHome={() => navigateToMode({ view: 'home' }, { playSound: false })}
              onRequestSignIn={openSignUpModal}
              draft={dynamicDraft}
              onDraftChange={setDynamicDraft}
              initialView={dynamicInitialView}
              openLibraryNonce={dynamicOpenLibraryNonce}
              scrollResetNonce={navigationScrollNonce}
              libraryQuery={dynamicLibraryQuery}
              onLibraryQueryChange={setDynamicLibraryQuery}
            />
          </Suspense>
        ) : activeView === 'admin' ? (
          <Suspense fallback={<LoadingStateCard title="Loading Admin Activity..." />}>
            <AdminActivityView
              key={`admin:${user?.uid ?? 'guest'}`}
              onBackHome={() => navigateToMode({ view: 'home' }, { playSound: false })}
              onRequestSignIn={openAuthModal}
            />
          </Suspense>
        ) : (
          <LandingPage
            onEnterCampaign={() => navigateToMode({ view: 'campaign', subView: 'rooms' })}
            onExploreAcademy={() => navigateToMode({ view: 'academy' })}
            onExploreDynamic={() => navigateToMode({ view: 'dynamic' })}
          />
        )}
        </>
        )}
        </div>
      </main>

      <GlobalFooter
        onShareFeedback={() => {
          soundFX.click();
          openFeedbackModal('general');
        }}
        onReportBug={() => {
          soundFX.click();
          openFeedbackModal('bug');
        }}
        onRequestFeature={() => {
          soundFX.click();
          openFeedbackModal('feature');
        }}
        onOpenPrivacyPolicy={openPrivacyPolicy}
        onOpenTermsOfService={openTermsOfService}
        hasMobileBottomBar={eligibilityAcknowledged}
      />

      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            open={authModalOpen}
            initialMode={authModalInitialMode}
            onClose={() => setAuthModalOpen(false)}
          />
        </Suspense>
      )}
      {accountModalOpen && (
        <Suspense fallback={null}>
          <AccountProfileModal
            key={user?.uid ?? 'guest'}
            open={accountModalOpen}
            onClose={() => setAccountModalUid(null)}
            user={user}
            resolvedDisplayName={navDisplayName}
            displayNameSource={displayNameSource ?? 'provider'}
            providerDisplayName={providerDisplayName ?? null}
            campaignCallsign={progress.callsign}
            getIdToken={getFreshToken}
            getAuthSessionEpoch={getAuthSessionEpoch}
            onSaveDisplayName={updateAccountDisplayName}
            onResetToProvider={resetAccountDisplayNameToProvider}
            onOpenAdminActivity={
              isAdmin
                ? () => navigateToMode({ view: 'admin' }, { playSound: false })
                : undefined
            }
            onOpenPrivacyPolicy={openPrivacyPolicy}
            reauthenticateWithGoogle={reauthenticateWithGoogle}
            reauthenticateWithPassword={reauthenticateWithPassword}
            onAccountDeleted={handleAccountDeleted}
            onSignOut={handleRequestSignOut}
          />
        </Suspense>
      )}
      {pendingSignOutWarnings && pendingSignOutWarnings.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 dark:bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="signout-unsynced-dialog-title"
          data-testid="signout-unsynced-warning-dialog"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-2xl">
            <h2
              id="signout-unsynced-dialog-title"
              className="text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              Unsynchronized Changes Detected
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Some recent edits have not been confirmed as saved to your cloud account:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-amber-800 dark:text-amber-300">
              {pendingSignOutWarnings.map((warning) => (
                <li key={`${warning.source}:${warning.detail}`}>{warning.detail}</li>
              ))}
            </ul>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Your previously saved cloud progress will not be deleted. Signing out now clears this
              account&apos;s local browser data, so unsynchronized local edits may be lost.
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                data-testid="signout-warning-cancel-btn"
                onClick={() => {
                  soundFX.click();
                  setPendingSignOutWarnings(null);
                }}
                className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Stay Signed In
              </button>
              <button
                type="button"
                data-testid="signout-warning-confirm-btn"
                disabled={signingOut}
                onClick={() => {
                  soundFX.click();
                  void executeSignOut();
                }}
                className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer disabled:opacity-60"
              >
                Sign Out &amp; Clear Local Data
              </button>
            </div>
          </div>
        </div>
      )}
      {feedbackModalKind !== null && (
        <Suspense fallback={null}>
          <FeedbackModal
            open={feedbackModalKind !== null}
            kind={feedbackModalKind ?? 'bug'}
            context={feedbackContext}
            onClose={() => setFeedbackModalKind(null)}
          />
        </Suspense>
      )}
    </div>
    </AiAssistantProvider>
  );
}
