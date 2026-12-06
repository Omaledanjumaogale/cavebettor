<script lang="ts">
  import { Check, Minus, X } from '@lucide/svelte';
  import type { Fixture } from '#lib/types';
  import { gradeSelection, type Grade } from '#lib/engine/grading';

  /**
   * Model-call grade for a finished fixture.
   *
   * A finished match is checked against every call the board published for it:
   * the leading value selection, the recommended pick and every ranked
   * alternative are graded individually, so a match where one model call hit
   * and another missed shows both a green tick and a red cross instead of
   * hiding the loss behind the headline pick.
   *
   *  · won   — every graded call won
   *  · lost  — no graded call won
   *  · mixed — at least one won and at least one lost (tick and cross together)
   *  · void  — every call voided (push) / settled without a result
   *  · none  — nothing to grade yet (match not finished, or no call published)
   */
  let {
    fixture,
    calls,
    size = 'xs',
    showLabel = false
  }: {
    fixture: Fixture;
    calls: { marketId?: string; market?: string; selection: string }[];
    size?: 'xs' | 'sm' | 'md';
    showLabel?: boolean;
  } = $props();

  const px = $derived(size === 'xs' ? 'h-3.5 w-3.5' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4');
  const icon = $derived(size === 'xs' ? 9 : size === 'md' ? 13 : 11);

  const grades = $derived<Grade[]>(
    fixture.status === 'finished'
      ? calls
          .filter((call) => call?.selection)
          .map((call) => gradeSelection(fixture, call.marketId ?? '', call.selection))
          .filter((grade): grade is Exclude<Grade, null> => grade !== null)
      : []
  );
  const won = $derived(grades.filter((g) => g === 'won').length);
  const lost = $derived(grades.filter((g) => g === 'lost').length);
  const voided = $derived(grades.filter((g) => g === 'void').length);
  const state = $derived(
    !grades.length ? 'none' : lost === 0 && won > 0 ? 'won' : won === 0 && lost > 0 ? 'lost' : won && lost ? 'mixed' : 'void'
  );
  const label = $derived(
    state === 'won' ? `Model calls won (${won}/${grades.length})`
    : state === 'lost' ? `Model calls lost (${lost}/${grades.length})`
    : state === 'mixed' ? `${won} call${won === 1 ? '' : 's'} won, ${lost} lost`
    : state === 'void' ? `Calls voided (${voided})`
    : ''
  );
</script>

{#if state !== 'none'}
  <span class="inline-flex items-center gap-1" title={label} aria-label={label}>
    {#if state === 'won' || state === 'mixed'}
      <span class={`inline-flex ${px} shrink-0 items-center justify-center rounded-full bg-mint/15 text-mint ring-1 ring-mint/30`}>
        <Check size={icon} stroke-width={3.5} />
      </span>
    {/if}
    {#if state === 'lost' || state === 'mixed'}
      <span class={`inline-flex ${px} shrink-0 items-center justify-center rounded-full bg-rose/15 text-rose ring-1 ring-rose/30`}>
        <X size={icon} stroke-width={3.5} />
      </span>
    {/if}
    {#if state === 'void'}
      <span class={`inline-flex ${px} shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-fog-dim ring-1 ring-white/10`}>
        <Minus size={icon} stroke-width={3} />
      </span>
    {/if}
    {#if showLabel}<span class="text-[9.5px] text-fog-dim">{state === 'mixed' ? `${won}·${lost}` : state === 'won' ? 'won' : state === 'lost' ? 'lost' : 'void'}</span>{/if}
  </span>
{/if}
