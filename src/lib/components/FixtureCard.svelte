<script lang="ts">
  import { LEAGUE_MAP } from '#lib/data/catalog';
  import { awayTeam, fixtureLeague, homeTeam } from '#lib/data/registry';
  import type { Fixture } from '#lib/types';
  import type { PredictionCard } from '#lib/snapshot';
  import { countdown, formatDate, formatKickoff, formatTime } from '#lib/format';
  import TeamBadge from './TeamBadge.svelte';
  import SportGlyph from './SportGlyph.svelte';
  import KickoffClock from './KickoffClock.svelte';
  import ProbabilityBar from './ProbabilityBar.svelte';
  import ScoreProgression from './ScoreProgression.svelte';
  import ConfidenceMeter from './ConfidenceMeter.svelte';
  import GradeBadge from './GradeBadge.svelte';
  import { gradeSelection, type Grade } from '#lib/engine/grading';

  let { fixture, prediction, compact = false }: { fixture: Fixture; prediction: PredictionCard; compact?: boolean } = $props();
  const league = $derived(fixtureLeague(fixture));
  const home = $derived(homeTeam(fixture));
  const away = $derived(awayTeam(fixture));
  const live = $derived(fixture.status === 'live' || fixture.status === 'halftime');
  const finished = $derived(fixture.status === 'finished');
  const topPick = $derived(prediction.valueBets[0]);
  const call = $derived(topPick ?? (prediction.recommended?.selection ? prediction.recommended : null));
  const callGrade = $derived<Grade>(
    finished && call ? gradeSelection(fixture, call.marketId ?? '', call.selection) : null
  );
</script>

<a
  href={`/fixtures/${fixture.id}`}
  class="panel panel-hover group relative block overflow-hidden p-4"
  aria-label={`${home.name} vs ${away.name} analysis`}
>
  <div class="mb-1 flex items-center justify-between gap-2">
    <div class="flex min-w-0 items-center gap-2">
      <SportGlyph sport={fixture.sport} />
      <span class="h-4 w-1 shrink-0 rounded-full" style={`background:${league?.colour ?? '#c9ff4d'}`}></span>
      <span class="truncate text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fog">
        {league?.name ?? fixture.leagueId}
      </span>
    </div>
    {#if live}
      <span class="chip chip-mint shrink-0 !py-0.5">
        <span class="live-dot h-1.5 w-1.5 rounded-full bg-mint"></span>
        {fixture.period} · {fixture.minute}′
      </span>
    {:else if finished}
      <span class="chip shrink-0 !py-0.5">Full time</span>
    {:else}
      <KickoffClock kickoff={fixture.kickoff} />
    {/if}
  </div>

  <div class="mb-3 flex min-w-0 items-center gap-1 text-[10px] text-fog-dim">
    {#if league?.country}<span class="shrink-0">{league.country}</span>{/if}
    {#if fixture.round}<span class="shrink-0">·</span><span class="truncate">{fixture.round}</span>{/if}
    <span class="ml-auto shrink-0">{formatDate(fixture.kickoff, { weekday: 'short', day: '2-digit', month: 'short' })}</span>
    {#if !live && !finished}<span class="shrink-0">· {formatKickoff(fixture.kickoff)}</span>{/if}
  </div>

  <div class="space-y-2">
    <div class="flex items-center justify-between gap-3">
      <TeamBadge team={home} size={26} showName />
      <span class={`num shrink-0 text-[17px] font-bold ${finished || live ? 'text-white' : 'text-fog-dim'}`}>{finished || live ? fixture.score.home : ''}</span>
    </div>
    <div class="flex items-center justify-between gap-3">
      <TeamBadge team={away} size={26} showName />
      <span class={`num shrink-0 text-[17px] font-bold ${finished || live ? 'text-white' : 'text-fog-dim'}`}>{finished || live ? fixture.score.away : ''}</span>
    </div>
  </div>

  {#if live || finished}
    <div class="mt-2.5"><ScoreProgression {fixture} compact limit={6} /></div>
  {/if}

  <div class="mt-3.5">
    <ProbabilityBar
      home={prediction.probabilities.home}
      draw={prediction.probabilities.draw}
      away={prediction.probabilities.away}
      homeLabel={home.name}
      awayLabel={away.name}
      compact={compact}
    />
  </div>

  <div class="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.055] pt-3">
    <div class="min-w-0">
      {#if topPick}
        <div class="line-clamp-2 text-[11.5px] font-semibold leading-snug text-white">{topPick.selection}</div>
        <div class="mt-0.5 flex items-center gap-1.5 text-[10px]">
          <GradeBadge grade={callGrade} size="xs" />
          <span class="num font-semibold text-lime">{topPick.odds.toFixed(2)}</span>
          <span class="text-fog-dim">·</span>
          <span class="num font-semibold text-mint">+{(topPick.edge * 100).toFixed(1)}% edge</span>
        </div>
      {:else}
        <div class="line-clamp-2 text-[11.5px] font-medium leading-snug text-fog">{prediction.recommended.selection}</div>
        <div class="mt-0.5 text-[10px] text-fog-dim">No value above threshold</div>
      {/if}
    </div>
    <ConfidenceMeter value={prediction.confidence} size="sm" showLabel={false} />
  </div>
</a>
