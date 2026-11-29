<script lang="ts">
  import { Check, Minus, X } from '@lucide/svelte';
  import type { Grade } from '#lib/engine/grading';

  let { grade, size = 'sm' }: { grade: Grade; size?: 'xs' | 'sm' | 'md' } = $props();

  const px = $derived(size === 'xs' ? 'h-3.5 w-3.5' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4');
  const icon = $derived(size === 'xs' ? 9 : size === 'md' ? 13 : 11);
  const tone = $derived(
    grade === 'won'
      ? 'bg-mint/15 text-mint ring-1 ring-mint/30'
      : grade === 'lost'
        ? 'bg-rose/15 text-rose ring-1 ring-rose/30'
        : 'bg-white/[0.06] text-fog-dim ring-1 ring-white/10'
  );
  const label = $derived(grade === 'won' ? 'Call won' : grade === 'lost' ? 'Call lost' : grade === 'void' ? 'Call void (push)' : '');
</script>

{#if grade}
  <span
    class={`inline-flex ${px} shrink-0 items-center justify-center rounded-full ${tone}`}
    title={label}
    aria-label={label}
  >
    {#if grade === 'won'}<Check size={icon} stroke-width={3.5} />{:else if grade === 'lost'}<X size={icon} stroke-width={3.5} />{:else}<Minus size={icon} stroke-width={3} />{/if}
  </span>
{/if}
