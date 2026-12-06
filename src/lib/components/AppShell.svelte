<script lang="ts">
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import {
    LayoutDashboard, CalendarDays, Radio, Sparkles, Coins, BrainCircuit, Database,
    ChartNoAxesCombined, WalletCards, NotebookPen, Settings, CreditCard, ShieldCheck,
    Search, Bell, Menu, X, ArrowUpRight, CircleHelp, LogOut, Command,
    Activity, Volleyball, Snowflake, CircleDot, Ticket, ToggleLeft, Globe, Network, Bot
  } from '@lucide/svelte';
  import { onMount } from 'svelte';
  import BrandMark from './BrandMark.svelte';
  import ThemeToggle from './ThemeToggle.svelte';
  import { betslip } from '#lib/betslip.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import InstallApp from './InstallApp.svelte';
  import { pwa } from '#lib/pwa.svelte';
  import { hydrateSession, session } from '#lib/session.svelte';

  let {
    children,
    liveCount = 0,
    fixturesCount = 0,
    ecosystem = null
  }: {
    children: Snippet;
    liveCount?: number;
    fixturesCount?: number;
    ecosystem?: { appId: string; hubUrl: string; sso: boolean; descriptor: string } | null;
  } = $props();

  let searchOpen = $state(false);
  let drawer = $state(false);
  let notificationsOpen = $state(false);

  // Two navigation surfaces: the punter's workspace and the owner console.
  // Admin-only desks live in the console, not in the public menu.
  let adminView = $state(false);

  // The viewer is hydrated once into a shared reactive store. Components such
  // as the dashboard greeting read the same identity without a second request.
  const me = $derived(session.viewer);
  const viewerRole = $derived(String(me?.role ?? 'viewer'));
  const signedIn = $derived(Boolean(session.signedIn && me));
  // The console belongs to the super admin alone — no delegated admin roles.
  const canAdmin = $derived(viewerRole === 'super_admin');

  onMount(() => {
    try {
      adminView = localStorage.getItem('cb_view') === 'admin';
    } catch {
      adminView = false;
    }
    void hydrateSession();
  });

  function setView(next: boolean) {
    adminView = next;
    try {
      localStorage.setItem('cb_view', next ? 'admin' : 'user');
    } catch {
      /* storage can be blocked; the in-memory state still works */
    }
    drawer = false;
  }

  const userNav = $derived([
    {
      label: 'Intelligence',
      items: [
        { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, badge: '' },
        { href: '/fixtures', label: 'Fixtures', icon: CalendarDays, badge: String(fixturesCount) },
        { href: '/live', label: 'Live now', icon: Radio, badge: liveCount ? String(liveCount) : '', live: liveCount > 0 },
        { href: '/predictions', label: 'Value board', icon: Sparkles, badge: '' },
        { href: '/odds', label: 'Odds & markets', icon: Coins, badge: '' }
      ]
    },
    {
      label: 'Sport desks',
      items: [
        { href: '/sports', label: 'All desks', icon: LayoutDashboard, badge: '' },
        { href: '/sports/football', label: 'Football desk', icon: Activity, badge: '' },
        { href: '/sports/basketball', label: 'Basketball desk', icon: Volleyball, badge: '' },
        { href: '/sports/nba', label: 'NBA desk', icon: Volleyball, badge: '' },
        { href: '/sports/icehockey', label: 'Ice hockey desk', icon: Snowflake, badge: '' },
        { href: '/sports/baseball', label: 'Baseball desk', icon: CircleDot, badge: '' },
        { href: '/sports/tennis', label: 'Tennis desk', icon: CircleDot, badge: '' }
      ]
    },
    {
      label: 'My workspace',
      items: [
        { href: '/betslip', label: 'Betslip builder', icon: Ticket, badge: '' },
        { href: '/paper', label: 'Paper desk', icon: WalletCards, badge: '' }
      ]
    },
    {
      label: 'Account',
      items: [
        { href: '/settings', label: 'Settings', icon: Settings, badge: '' },
        { href: '/pricing', label: 'Subscription', icon: CreditCard, badge: '' }
      ]
    },
    {
      label: 'E-WIN ecosystem',
      items: [
        { href: '/', label: 'Landing page', icon: Globe, badge: '' },
        {
          href: ecosystem?.hubUrl ?? 'https://ewinproject.org',
          label: 'E-WIN Project hub',
          icon: Network,
          badge: '',
          external: true
        },
        { href: 'https://gurubot.ewinproject.org', label: 'GuruBot analyst', icon: Bot, badge: 'AI', external: true }
      ]
    }
  ]);

  const consoleNav = $derived([
    {
      label: 'Owner console',
      items: [
        { href: '/admin', label: 'Console overview', icon: ShieldCheck, badge: '' },
        { href: '/admin/shortlist', label: 'Shortlist board', icon: Sparkles, badge: '' },
        { href: '/models', label: 'Model lab', icon: BrainCircuit, badge: '' },
        { href: '/scrapers', label: 'Data pipeline', icon: Database, badge: '' }
      ]
    },
    {
      label: 'Research',
      items: [
        { href: '/analytics', label: 'Performance', icon: ChartNoAxesCombined, badge: '' },
        { href: '/workspace', label: 'Research notes', icon: NotebookPen, badge: '' }
      ]
    },
    {
      label: 'Operations',
      items: [
        { href: '/settings', label: 'Settings', icon: Settings, badge: '' },
        { href: '/pricing', label: 'Subscription', icon: CreditCard, badge: '' }
      ]
    },
    {
      label: 'E-WIN ecosystem',
      items: [
        { href: '/dashboard', label: 'User dashboard', icon: LayoutDashboard, badge: '' },
        { href: '/', label: 'Landing page', icon: Globe, badge: '' },
        {
          href: ecosystem?.hubUrl ?? 'https://ewinproject.org',
          label: 'E-WIN Project hub',
          icon: Network,
          badge: '',
          external: true
        },
        { href: 'https://gurubot.ewinproject.org', label: 'GuruBot analyst', icon: Bot, badge: 'AI', external: true }
      ]
    }
  ]);

  const nav = $derived(adminView && canAdmin ? consoleNav : userNav);

  const active = (href: string) => {
    const path = page.url.pathname;
    if (href === '/dashboard') return path === '/dashboard';
    // "/sports" is a hub page — only highlight it on the hub itself.
    if (href === '/sports') return path === '/sports';
    return path.startsWith(href);
  };
  const currentLabel = $derived(
    nav.flatMap((g) => g.items).find((i) => active(i.href))?.label ?? 'Overview'
  );
  const viewer = $derived.by(() => {
    if (me) {
      return {
        ...me,
        workspace: me.workspace || 'CaveBettor',
        name: me.name || 'Member',
        email: me.email || '',
        avatar: me.avatar || 'CB'
      };
    }
    return {
      name: 'Guest',
      email: 'Sign in to personalise your board',
      avatar: '?',
      role: 'viewer' as const,
      workspace: 'CaveBettor'
    };
  });
  const plan = $derived.by(() => {
    if (me) {
      return {
        id: me.planId ?? 'pro',
        name: me.planName || 'CaveBettor Pro',
        priceNgn: me.planPriceNgn ?? 3000,
        interval: me.planInterval ?? 'month'
      };
    }
    return { id: 'starter', name: 'Free board', priceNgn: 0, interval: 'month' };
  });

  const planCadence = $derived(plan.interval === 'week' ? 'week' : 'month');

  const notifications = $derived([
    liveCount > 0
      ? { href: '/live', title: `${liveCount} matches live now`, detail: 'Open the live desk for in-play scores and settlement.', tone: 'mint' }
      : { href: '/fixtures', title: 'No matches live right now', detail: 'The board refreshes as the provider feed moves.', tone: 'fog' },
    {
      href: '/predictions',
      title: 'Value board is current',
      detail: 'Every price is checked against the model edge before it is published.',
      tone: 'lime'
    },
    signedIn
      ? { href: '/settings', title: `${plan.name} · ${plan.priceNgn ? `₦${plan.priceNgn.toLocaleString('en-NG')}/${planCadence}` : 'free access'}`, detail: 'Manage your plan, devices and billing.', tone: 'sky' }
      : { href: '/auth/login', title: 'Save your workspace', detail: 'Sign in with E-WIN to sync your betslip and paper desk.', tone: 'amber' }
  ]);

  const mobileItems = $derived(
    adminView && canAdmin
      ? [
          { href: '/admin', label: 'Console', icon: ShieldCheck },
          { href: '/models', label: 'Models', icon: BrainCircuit },
          { href: '/scrapers', label: 'Pipeline', icon: Database },
          { href: '/analytics', label: 'Stats', icon: ChartNoAxesCombined }
        ]
      : [
          { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
          { href: '/fixtures', label: 'Fixtures', icon: CalendarDays },
          { href: '/live', label: 'Live', icon: Radio },
          { href: '/predictions', label: 'Value', icon: Sparkles },
          { href: '/betslip', label: 'Betslip', icon: Ticket }
        ]
  );
</script>

<div class="app-shell min-h-screen">
  <!-- Desktop sidebar -->
  <aside class="fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col border-r border-white/[0.07] bg-pitch-950/80 backdrop-blur-xl lg:flex">
    <div class="flex h-16 shrink-0 items-center justify-between px-5">
      <a href="/dashboard" aria-label="CaveBettor command centre"><BrandMark size={34} withWordmark /></a>
      <a href="/" class="btn-icon !h-7 !w-7" aria-label="Open the public landing page" title="Landing page"><Globe size={13} /></a>
    </div>

    {#if canAdmin}
      <button
        onclick={() => setView(!adminView)}
        class={`mx-3 mb-2 flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition ${adminView ? 'border-rose/30 bg-rose/[0.08] text-rose' : 'border-lime/25 bg-lime/[0.06] text-lime'}`}
      >
        <span class="flex items-center gap-1.5">
          <ToggleLeft size={13} />
          {adminView ? 'Admin console' : 'User view'}
        </span>
        <span class="rounded-md bg-black/25 px-1.5 py-0.5 text-[9px] uppercase tracking-wide">{adminView ? 'switch to user' : 'switch to admin'}</span>
      </button>
    {/if}

    <div class="mx-3 mb-3 shrink-0 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10px] font-semibold uppercase tracking-[0.16em] text-fog-dim">Workspace</span>
        <span class={`h-1.5 w-1.5 rounded-full ${signedIn ? 'bg-mint' : 'bg-fog-dim'}`}></span>
      </div>
      <div class="mt-0.5 truncate text-[12.5px] font-semibold text-white">{viewer.workspace}</div>
      <div class="mt-0.5 truncate text-[10px] text-fog-dim">{signedIn ? 'Synced to your account' : 'Public board · sign in to sync'}</div>
    </div>

    <nav class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 scrollbar-none">
      {#each nav as group}
        <div class="mb-4">
          <div class="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-fog-dim/80">{group.label}</div>
          {#each group.items as item}
            <a
              href={item.href}
              target={(item as { external?: boolean }).external ? '_blank' : undefined}
              rel={(item as { external?: boolean }).external ? 'noopener noreferrer' : undefined}
              class={`group mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition ${active(item.href) ? 'bg-lime/[0.09] font-semibold text-lime ring-1 ring-inset ring-lime/15' : 'text-white/64 hover:bg-white/[0.04] hover:text-white/90'}`}
            >
              <item.icon size={16} strokeWidth={active(item.href) ? 2.2 : 1.8} class={active(item.href) ? 'text-lime' : 'text-fog-dim group-hover:text-white/80'} />
              <span class="flex-1 truncate">{item.label}</span>
              {#if (item as { live?: boolean }).live && liveCount > 0}
                <span class="flex items-center gap-1 rounded-full bg-mint/12 px-1.5 py-0.5 text-[9.5px] font-bold text-mint">
                  <span class="live-dot h-1 w-1 rounded-full bg-mint"></span>{item.badge}
                </span>
              {:else if item.badge}
                <span class="num rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[9.5px] font-semibold text-fog">{item.badge}</span>
              {/if}
            </a>
          {/each}
        </div>
      {/each}
    </nav>

    <div class="mx-3 mb-3 shrink-0 rounded-xl border border-lime/15 bg-gradient-to-br from-lime/[0.09] to-transparent p-3">
      <div class="flex items-center justify-between">
        <span class="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-lime/80">Current plan</span>
        {#if signedIn}<span class="chip chip-lime !px-1.5 !py-0 !text-[9px]">Active</span>{:else}<span class="chip !px-1.5 !py-0 !text-[9px]">Free</span>{/if}
      </div>
      <div class="mt-1.5 text-[12.5px] font-semibold text-white">{plan.name}</div>
      {#if plan.priceNgn > 0}
        <div class="num mt-0.5 text-[11px] text-fog">₦{plan.priceNgn.toLocaleString('en-NG')} / {plan.interval === 'week' ? 'week' : 'month'}</div>
      {:else}
        <div class="mt-0.5 text-[11px] text-fog">From ₦1,000 / week</div>
      {/if}
      <a href={signedIn ? '/settings' : '/pricing'} class="mt-2.5 flex items-center gap-1 text-[10.5px] font-semibold text-lime hover:underline">{signedIn ? 'Manage plan' : 'See plans'} <ArrowUpRight size={11} /></a>
    </div>

    <div class="flex shrink-0 items-center gap-2.5 border-t border-white/[0.07] px-4 py-3">
      <span class="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-mint to-sky text-[11px] font-bold text-pitch-950">{viewer.avatar}</span>
      <div class="min-w-0 flex-1">
        <div class="truncate text-[11.5px] font-semibold text-white">{viewer.name}</div>
        <div class="truncate text-[9.5px] text-fog-dim">{viewer.email}</div>
      </div>
      {#if signedIn}
        <a href="/settings" class="btn-icon !h-7 !w-7" aria-label="Account settings"><Settings size={13} /></a>
        <a href="/auth/logout" class="btn-icon !h-7 !w-7" aria-label="Sign out" title="Sign out"><LogOut size={13} /></a>
      {:else}
        <a href="/auth/login" class="btn btn-ghost !py-1.5 !text-[10px]" aria-label="Sign in">Sign in</a>
      {/if}
    </div>
  </aside>

  <!-- Mobile drawer -->
  {#if drawer}
    <div class="fixed inset-0 z-[80] lg:hidden">
      <button class="absolute inset-0 bg-black/70 backdrop-blur-sm" aria-label="Close menu" onclick={() => (drawer = false)}></button>
      <div class="animate-in absolute inset-y-0 left-0 flex w-[286px] flex-col border-r border-white/10 bg-pitch-950">
        <div class="flex h-16 items-center justify-between px-4">
          <BrandMark size={30} withWordmark />
          <button class="btn-icon" onclick={() => (drawer = false)} aria-label="Close menu"><X size={16} /></button>
        </div>

        <a
          href="/"
          onclick={() => (drawer = false)}
          class="mx-3 mb-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[12.5px] font-semibold text-white/80"
        >
          <LayoutDashboard size={15} class="text-fog-dim" /> Landing page
          <ArrowUpRight size={12} class="ml-auto text-fog-dim" />
        </a>

        <!-- PWA: install into the device, and the hub this app belongs to. -->
        <div class="mx-3 mb-3 space-y-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
          <div class="px-1.5 pt-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-fog-dim">App</div>
          <InstallApp variant="button" />
          <a
            href={ecosystem?.hubUrl ?? 'https://ewinproject.org'}
            target="_blank"
            rel="noopener"
            onclick={() => (drawer = false)}
            class="flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] text-white/70 transition hover:bg-white/5"
          >
            <Network size={15} class="text-sky" />
            <span class="min-w-0 flex-1">
              E-WIN Project hub
              <span class="block text-[9.5px] text-fog-dim">{ecosystem?.sso ? 'Single sign-on connected' : 'Open the ecosystem'}</span>
            </span>
            <ArrowUpRight size={12} class="text-fog-dim" />
          </a>
        </div>

        {#if canAdmin}
          <button
            onclick={() => setView(!adminView)}
            class={`mx-3 mb-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-[12px] font-semibold ${adminView ? 'border-rose/30 bg-rose/[0.08] text-rose' : 'border-lime/25 bg-lime/[0.06] text-lime'}`}
          >
            <span class="flex items-center gap-1.5"><ToggleLeft size={14} /> {adminView ? 'Admin console' : 'User view'}</span>
            <span class="text-[9.5px] uppercase tracking-wide">{adminView ? 'to user' : 'to admin'}</span>
          </button>
        {/if}
        <nav class="flex-1 overflow-y-auto px-3 pb-6">
          {#each nav as group}
            <div class="mb-4">
              <div class="mb-1 px-2 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-fog-dim">{group.label}</div>
              {#each group.items as item}
                <a href={item.href} target={(item as { external?: boolean }).external ? '_blank' : undefined} rel={(item as { external?: boolean }).external ? 'noopener noreferrer' : undefined} onclick={() => (drawer = false)} class={`mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13.5px] ${active(item.href) ? 'bg-lime/10 font-semibold text-lime' : 'text-white/70'}`}>
                  <item.icon size={17} class={active(item.href) ? 'text-lime' : 'text-fog-dim'} />
                  {item.label}
                  {#if item.badge}<span class="num ml-auto rounded bg-white/5 px-1.5 py-0.5 text-[9.5px] text-fog">{item.badge}</span>{/if}
                </a>
              {/each}
            </div>
          {/each}
        </nav>
        <div class="border-t border-white/10 p-4 text-[11px] text-fog">
          {#if signedIn}
            Signed in as <span class="text-white">{viewer.name}</span>
            <div class="mt-1 text-[10px] text-fog-dim">{plan.name} · {plan.priceNgn ? `₦${plan.priceNgn.toLocaleString('en-NG')}/${planCadence}` : 'free access'}</div>
            <a href="/auth/logout" class="mt-2 inline-flex items-center gap-1 text-[10.5px] text-rose hover:underline"><LogOut size={11} /> Sign out</a>
          {:else}
            <span class="text-white">Browsing as a guest</span>
            <a href="/auth/login" class="mt-2 flex items-center gap-1 text-[11px] font-semibold text-lime hover:underline">Sign in to sync <ArrowUpRight size={11} /></a>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <!-- Main -->
  <div class="lg:pl-[248px]">
    {#if pwa.updateReady}
      <div class="flex items-center justify-center gap-2 bg-lime/90 px-3 py-1.5 text-[11px] font-semibold text-pitch-950">
        New version of CaveBettor is ready
        <button class="rounded-md bg-pitch-950/85 px-2 py-0.5 text-[10px] text-lime" onclick={() => pwa.applyUpdate()}>Reload</button>
      </div>
    {/if}
    <header class="sticky top-0 z-30 border-b border-white/[0.07] bg-void/75 backdrop-blur-xl">
      <div class="flex h-14 items-center gap-2.5 px-3.5 sm:h-16 sm:gap-3 sm:px-6">
        <button class="btn-icon lg:hidden" onclick={() => (drawer = true)} aria-label="Open menu"><Menu size={16} /></button>
        <div class="hidden min-w-0 items-center gap-2 text-[11px] sm:flex">
          <span class="text-fog-dim">Workspace</span>
          <span class="text-fog-dim">/</span>
          <span class="font-semibold text-white">{currentLabel}</span>
        </div>

        <!-- Compact search trigger on phones, full field from sm upwards. -->
        <button
          onclick={() => (searchOpen = true)}
          class="btn-icon ml-auto shrink-0 sm:hidden"
          aria-label="Search"
        >
          <Search size={15} />
        </button>

        <button
          onclick={() => (searchOpen = true)}
          class="ml-auto hidden h-9 w-full max-w-[300px] items-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.025] px-3 text-left text-[11.5px] text-fog-dim transition hover:border-white/20 hover:bg-white/[0.05] sm:flex"
        >
          <Search size={13} />
          <span class="flex-1 truncate">Search teams, fixtures, models…</span>
          <kbd class="hidden items-center gap-0.5 rounded border border-white/10 px-1.5 py-0.5 text-[9px] md:flex"><Command size={8} /> K</kbd>
        </button>

        <a href="/live" class="hidden shrink-0 items-center gap-1.5 rounded-full border border-mint/25 bg-mint/[0.08] px-2.5 py-1.5 text-[10px] font-semibold text-mint sm:flex">
          <span class="live-dot h-1.5 w-1.5 rounded-full bg-mint"></span>{liveCount} live
        </a>

        <div class="hidden shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[10px] font-semibold text-white/70 md:flex">
          <span class="text-lime">₦</span> NGN
        </div>

        {#if canAdmin}
          <button
            onclick={() => setView(!adminView)}
            class={`btn-icon shrink-0 ${adminView ? '!border-rose/30 !text-rose' : '!border-lime/25 !text-lime'}`}
            aria-label={adminView ? 'Switch to user view' : 'Switch to the admin console'}
            title={adminView ? 'Switch to user view' : 'Switch to the admin console'}
          >
            <ToggleLeft size={15} />
          </button>
        {/if}

        <a href="/betslip" class="btn-icon relative shrink-0" aria-label={`Betslip: ${betslip.count} selections`} title="Betslip">
          <Ticket size={15} />
          {#if betslip.count}
            <span class="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-lime px-1 text-[9px] font-bold text-pitch-950">{betslip.count}</span>
          {/if}
        </a>
        <ThemeToggle compact />
        <div class="relative shrink-0">
          <button
            class="btn-icon relative"
            aria-label="Board notifications"
            aria-expanded={notificationsOpen}
            onclick={() => (notificationsOpen = !notificationsOpen)}
          >
            <Bell size={15} />
            {#if liveCount > 0}<span class="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-mint"></span>{/if}
          </button>
          {#if notificationsOpen}
            <div class="animate-in absolute right-0 top-11 z-50 w-[310px] overflow-hidden rounded-2xl border border-white/10 bg-pitch-950/95 shadow-2xl backdrop-blur-xl">
              <div class="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
                <span class="text-[11px] font-semibold uppercase tracking-[0.14em] text-fog-dim">Board signals</span>
                <span class="chip !px-2 !py-0.5 !text-[9.5px]">{liveCount} live</span>
              </div>
              {#each notifications as note}
                <a href={note.href} onclick={() => (notificationsOpen = false)} class="flex gap-3 border-b border-white/[0.05] px-4 py-3 transition last:border-0 hover:bg-white/[0.04]">
                  <span class={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${note.tone === 'mint' ? 'bg-mint' : note.tone === 'lime' ? 'bg-lime' : note.tone === 'amber' ? 'bg-amber' : note.tone === 'sky' ? 'bg-sky' : 'bg-fog-dim'}`}></span>
                  <span class="min-w-0">
                    <span class="block text-[12px] font-semibold leading-snug text-white">{note.title}</span>
                    <span class="mt-0.5 block text-[10.5px] leading-relaxed text-fog-dim">{note.detail}</span>
                  </span>
                </a>
              {/each}
            </div>
          {/if}
        </div>
        <a href={signedIn ? '/settings' : '/auth/login'} class="hidden items-center gap-2 sm:flex" aria-label={signedIn ? 'Account settings' : 'Sign in'}>
          <span class="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-mint to-sky text-[10px] font-bold text-pitch-950">{viewer.avatar}</span>
        </a>
      </div>
    </header>

    <main class="mx-auto w-full max-w-[1560px] px-3.5 pb-24 pt-4 sm:px-6 sm:pt-5 lg:pb-10">
      {@render children()}
    </main>

    <footer class="mx-auto hidden w-full max-w-[1560px] items-center justify-between gap-4 border-t border-white/[0.05] px-6 py-5 text-[10px] text-fog-dim lg:flex">
      <span>© 2026 CaveBettor. Intelligence, not a sportsbook. 18+ only. Gamble responsibly.</span>
      <div class="flex items-center gap-4">
        <a href="/pricing" class="hover:text-white">₦1,000/week · ₦3,000/month</a>
        <a href="/workspace" class="hover:text-white">Methodology</a>
        <a href="mailto:support@ewinproject.org" class="flex items-center gap-1 hover:text-white"><CircleHelp size={11} /> Support</a>
      </div>
    </footer>
  </div>

  <!-- Mobile bottom nav -->
  <nav class="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-pitch-950/95 backdrop-blur-xl lg:hidden">
    <div class="flex items-stretch justify-around px-1 pb-[max(6px,env(safe-area-inset-bottom))] pt-1.5">
      {#each mobileItems as item}
        <a href={item.href} class={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg px-0.5 py-1.5 text-[9px] font-medium ${active(item.href) ? 'text-lime' : 'text-fog-dim'}`}>
          <item.icon size={17} strokeWidth={active(item.href) ? 2.3 : 1.8} />
          {item.label}
        </a>
      {/each}
      <button onclick={() => (drawer = true)} class="flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg px-0.5 py-1.5 text-[9px] font-medium text-fog-dim">
        <Menu size={17} />
        More
      </button>
    </div>
  </nav>

  <CommandPalette bind:open={searchOpen} />
</div>
