<script lang="ts">
  import { CircleAlert, ShieldCheck, MonitorSmartphone, ArrowRight } from '@lucide/svelte';
  import BrandMark from '#lib/components/BrandMark.svelte';

  let { data } = $props();
  const next = $derived(data?.next && data.next !== '/' ? `?next=${encodeURIComponent(data.next)}` : '');
</script>

<svelte:head><title>Device limit reached — CaveBettor</title></svelte:head>

<div class="grid min-h-screen lg:grid-cols-[1fr_1.05fr]">
  <div class="flex flex-col justify-between px-5 py-6 sm:px-10">
    <a href="/" aria-label="CaveBettor home"><BrandMark size={36} withWordmark /></a>
    <div class="mx-auto w-full max-w-md py-10">
      <span class="chip chip-rose"><CircleAlert size={10} /> Security</span>
      <h1 class="display mt-4 text-[26px] font-bold tracking-tight text-white">This account is already open on two devices.</h1>
      <p class="mt-2 text-[12px] leading-relaxed text-fog">
        Every CaveBettor plan covers one account used on up to two of your own devices at the same time. A third device
        cannot open the account while the other two are active — that is how we keep your subscription yours and out of
        shared logins.
      </p>

      <div class="mt-5 space-y-2.5 text-[12px] text-fog">
        <div class="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <MonitorSmartphone size={15} class="mt-0.5 shrink-0 text-lime" />
          <div><span class="font-semibold text-white">Keep going on this device.</span><br />Sign out on one of the other two devices (Settings → Security → sign out), then refresh this page. Quiet devices free themselves automatically after 7 days away.</div>
        </div>
        <div class="flex items-start gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
          <ShieldCheck size={15} class="mt-0.5 shrink-0 text-mint" />
          <div><span class="font-semibold text-white">Need more devices?</span><br />Each E-WIN account gets two devices. Ask the workspace owner to invite extra analysts as their own accounts instead of sharing yours.</div>
        </div>
      </div>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <a href="/auth/login{next}" class="btn !py-2.5 text-[12px] font-semibold">Try again after signing out elsewhere <ArrowRight size={13} /></a>
        <a href="/pricing" class="text-[12px] text-fog hover:text-white">View plans</a>
      </div>
    </div>
    <div class="text-[10px] text-fog-dim">© 2026 CaveBettor · Lagos, Nigeria</div>
  </div>

  <div class="relative hidden overflow-hidden border-l border-white/[0.06] bg-pitch-900 lg:block">
    <div class="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(201,255,77,0.14),transparent_55%),radial-gradient(circle_at_75%_70%,rgba(53,231,161,0.10),transparent_50%)]"></div>
    <div class="relative flex h-full flex-col justify-center px-12">
      <div class="display text-[30px] font-bold leading-tight text-white">Two devices.<br /><span class="text-gradient">One account. Yours.</span></div>
      <p class="mt-4 max-w-md text-[13px] leading-relaxed text-fog">The device limit protects subscribers: it stops shared logins from burning through your plan while keeping your own laptop and phone side by side.</p>
    </div>
  </div>
</div>
