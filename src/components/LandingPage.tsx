import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Radar,
  Shield,
} from 'lucide-react';
import {
  ACADEMY_TOPICS,
  ACADEMY_TOTAL_CHALLENGES,
} from '../../shared/academy';
import { ALL_DYNAMIC_DOMAINS } from '../../shared/dynamicDomains';
import { DIFFICULTIES } from './dynamic/dynamicWorkspaceHelpers';
import { ROOMS } from '../data/levels';

interface LandingPageProps {
  onEnterCampaign: () => void;
  onExploreAcademy: () => void;
  onExploreDynamic: () => void;
}

export function LandingPage({
  onEnterCampaign,
  onExploreAcademy,
  onExploreDynamic,
}: LandingPageProps) {
  const campaignRoomCount = ROOMS.length;
  const academyChallengeCount = ACADEMY_TOTAL_CHALLENGES;
  const academyDomainCount = ACADEMY_TOPICS.length;
  const dynamicDomainCount = ALL_DYNAMIC_DOMAINS.length;
  const difficultyCount = DIFFICULTIES.length;
  const minDifficulty = DIFFICULTIES[0] ?? 'Easy';
  const maxDifficulty = DIFFICULTIES[DIFFICULTIES.length - 1] ?? 'Expert';

  const modes = [
    {
      id: 'campaign',
      title: 'Campaign Mode',
      tagline: 'Play. Investigate. Escape.',
      description:
        'Put your security instincts to the test in an immersive escape-room experience.',
      bullets: [
        `${campaignRoomCount} interactive cybersecurity escape rooms`,
        'Progressive missions and hands-on puzzles',
        'Earn scores and compete on the leaderboard',
        'Unlock rooms as you defeat security threats',
      ],
      buttonLabel: 'Enter Campaign',
      onSelect: onEnterCampaign,
      icon: Shield,
      accentBar: 'from-sky-500/80 via-cyan-500/70 to-sky-500/20',
      surfaceGradient:
        'from-sky-500/[0.045] via-transparent to-transparent dark:from-sky-400/[0.06] dark:via-transparent dark:to-transparent',
      cardHover:
        'hover:border-sky-400/70 dark:hover:border-sky-500/60',
      iconContainer:
        'bg-sky-50 dark:bg-sky-500/10 border-sky-200/90 dark:border-sky-500/25 text-sky-700 dark:text-sky-400',
      taglineClass: 'text-sky-700 dark:text-sky-400',
      bulletIconClass: 'text-sky-600 dark:text-sky-400',
      buttonClass:
        'bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950',
    },
    {
      id: 'academy',
      title: 'Training Academy',
      tagline: 'Build Your Skills.',
      description:
        'Develop practical cybersecurity expertise at your own pace.',
      bullets: [
        `${academyChallengeCount} structured challenges across ${academyDomainCount} security domains`,
        'Realistic logs, configurations and network evidence',
        `Progressive difficulty from ${minDifficulty} to ${maxDifficulty}`,
        'Instant evaluation, detailed solutions and AI tutoring',
      ],
      buttonLabel: 'Explore Academy',
      onSelect: onExploreAcademy,
      icon: BookOpen,
      accentBar: 'from-emerald-500/80 via-teal-500/70 to-emerald-500/20',
      surfaceGradient:
        'from-emerald-500/[0.045] via-transparent to-transparent dark:from-emerald-400/[0.06] dark:via-transparent dark:to-transparent',
      cardHover:
        'hover:border-emerald-400/70 dark:hover:border-emerald-500/60',
      iconContainer:
        'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/90 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-400',
      taglineClass: 'text-emerald-700 dark:text-emerald-400',
      bulletIconClass: 'text-emerald-600 dark:text-emerald-400',
      buttonClass:
        'bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950',
    },
    {
      id: 'dynamic',
      title: 'Dynamic Challenge Mode',
      tagline: 'Advance Your Skills.',
      description:
        'Go beyond predefined exercises with AI-powered security investigations.',
      bullets: [
        'Fresh, AI-powered cybersecurity scenarios',
        `${dynamicDomainCount} security domains and ${difficultyCount} difficulty levels`,
        'Multi-vendor environments and realistic evidence',
        'Personal challenge library and AI-powered feedback',
      ],
      buttonLabel: 'Explore Dynamic Mode',
      onSelect: onExploreDynamic,
      icon: Radar,
      accentBar: 'from-violet-500/80 via-purple-500/70 to-violet-500/20',
      surfaceGradient:
        'from-violet-500/[0.045] via-transparent to-transparent dark:from-violet-400/[0.06] dark:via-transparent dark:to-transparent',
      cardHover:
        'hover:border-violet-400/70 dark:hover:border-violet-500/60',
      iconContainer:
        'bg-violet-50 dark:bg-violet-500/10 border-violet-200/90 dark:border-violet-500/25 text-violet-700 dark:text-violet-400',
      taglineClass: 'text-violet-700 dark:text-violet-400',
      bulletIconClass: 'text-violet-600 dark:text-violet-400',
      buttonClass:
        'bg-violet-600 hover:bg-violet-700 dark:bg-violet-600 dark:hover:bg-violet-500 text-white',
    },
  ] as const;

  return (
    <div className="max-w-6xl mx-auto py-3 sm:py-6 lg:py-7 space-y-6 sm:space-y-8">
      {/* Hero section */}
      <section
        aria-labelledby="landing-hero-heading"
        className="relative overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 px-6 py-7 sm:px-9 sm:py-9 lg:px-11 lg:py-10"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 br-landing-grid opacity-60 dark:opacity-45"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-sky-500/[0.05] via-transparent to-violet-500/[0.04] dark:from-sky-400/[0.07] dark:via-transparent dark:to-violet-400/[0.05]"
        />

        <div className="relative max-w-3xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200/90 dark:border-sky-500/25 flex items-center justify-center shrink-0">
              <Shield
                className="w-5 h-5 text-sky-700 dark:text-sky-400"
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              <p className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-950 dark:text-white leading-tight">
                Breachroom
              </p>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Hands-On Cybersecurity Training Platform
              </p>
            </div>
          </div>

          <h1
            id="landing-hero-heading"
            className="font-display text-4xl sm:text-5xl lg:text-[3.5rem] font-bold tracking-tight text-slate-950 dark:text-white leading-[1.08] [text-wrap:balance]"
          >
            Think Like a Defender.
          </h1>

          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
            Master cybersecurity through realistic, interactive investigations. Learn by doing, not just reading.
          </p>

          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400 tabular-nums">
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {campaignRoomCount}
              </strong>{' '}
              Escape Rooms
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {academyChallengeCount}
              </strong>{' '}
              Academy Challenges
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {dynamicDomainCount}
              </strong>{' '}
              Dynamic Security Domains
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span>
              <strong className="font-semibold text-slate-900 dark:text-slate-100">
                {difficultyCount}
              </strong>{' '}
              Difficulty Levels
            </span>
          </div>
        </div>
      </section>

      {/* Three Training Modes */}
      <section aria-label="Game Modes" className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6 items-stretch">
          {modes.map((mode) => {
            const Icon = mode.icon;
            return (
              <article
                key={mode.id}
                className={`relative overflow-hidden rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/75 ${mode.cardHover} flex flex-col h-full transition-colors duration-150`}
              >
                <div
                  aria-hidden="true"
                  className={`h-[2px] w-full bg-gradient-to-r ${mode.accentBar}`}
                />
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 bg-gradient-to-b ${mode.surfaceGradient}`}
                />

                <div className="relative flex flex-col flex-1 p-5 sm:p-6">
                  <div className="space-y-3.5 flex-1">
                    <div className="flex items-start gap-3.5">
                      <div
                        className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${mode.iconContainer}`}
                      >
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <p className={`text-xs font-semibold tracking-tight ${mode.taglineClass}`}>
                          {mode.tagline}
                        </p>
                        <h2 className="font-display text-xl font-bold tracking-tight text-slate-950 dark:text-white leading-snug">
                          {mode.title}
                        </h2>
                      </div>
                    </div>

                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {mode.description}
                    </p>

                    <ul className="space-y-2.5 pt-1 text-sm text-slate-700 dark:text-slate-300">
                      {mode.bullets.map((item) => (
                        <li key={item} className="flex items-start gap-2.5">
                          <CheckCircle2
                            className={`w-4 h-4 shrink-0 mt-0.5 ${mode.bulletIconClass}`}
                            aria-hidden="true"
                          />
                          <span className="leading-snug tabular-nums">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 pt-5 border-t border-slate-200/80 dark:border-slate-800/80">
                    <button
                      type="button"
                      onClick={mode.onSelect}
                      className={`w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition-colors duration-150 whitespace-nowrap cursor-pointer ${mode.buttonClass}`}
                    >
                      <span>{mode.buttonLabel}</span>
                      <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
