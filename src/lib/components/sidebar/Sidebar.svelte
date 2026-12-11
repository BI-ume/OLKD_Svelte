<script lang="ts">
	import { onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { sidebarStore, sidebarIsOpen, sidebarShowCatalog, sidebarShowPrint, sidebarShowDraw, sidebarShowAlkis } from '$lib/stores/sidebarStore';
	import { configStore, componentsConfig, siteInfo } from '$lib/stores/configStore';
	import { helpStore } from '$lib/stores/helpStore';
	import { authStore, isLoggedIn, isAdmin, userName } from '$lib/stores/authStore';
	import { SearchBox, LoginModal } from '$lib/components/controls';
	import BackgroundSelection from './BackgroundSelection.svelte';
	import OverlaySelection from './OverlaySelection.svelte';
	import Legend from './Legend.svelte';
	import Catalog from './Catalog.svelte';
	import Print from './Print.svelte';
	import Draw from './Draw.svelte';
	import Alkis from './Alkis.svelte';
	import { alkisEnabled } from '$lib/layers/types';

	let showSearch = $derived($componentsConfig?.search !== false);
	let showBackgroundSelection = $derived($configStore.app?.components?.backgroundSelection !== false);
	let showLegend = $derived($configStore.app?.components?.legend !== false);
	let showPrintButton = $derived($configStore.app?.components?.print !== false);
	let showDrawButton = $derived($configStore.app?.components?.draw !== false);
	// Opt-in per project: needs the ALKIS database (ALKIS_DATABASE_URL)
	let showAlkisButton = $derived(alkisEnabled($configStore.app?.components?.alkis));
	let showHelp = $derived($configStore.app?.components?.helpTour !== false);
	let showLogin = $derived($configStore.app?.app?.showLogin !== false);
	let showSecondary = $derived($sidebarShowCatalog || $sidebarShowPrint || $sidebarShowDraw || $sidebarShowAlkis);

	// Header
	let title = $derived($configStore.app?.app?.title ?? 'bielefeldGEOCLIENT');
	let headerLogoLink = $derived($configStore.app?.app?.headerLogoLink ?? '#');

	// Footer (links and contact from backend/munimap/site_info.py)
	let mailtoHref = $derived.by(() => {
		const contact = $siteInfo?.contact;
		if (!contact) return null;
		const subject = encodeURIComponent(contact.emailSubject);
		const body = encodeURIComponent(browser ? 'Aktuelle URL: ' + window.location.href : '');
		return `mailto:${contact.email}?subject=${subject}&body=${body}`;
	});

	function handleOpenPrint() {
		sidebarStore.showPrint();
	}

	function handleOpenDraw() {
		sidebarStore.showDraw();
	}

	let showLoginModal = $state(false);

	function handleLogout() {
		authStore.logout();
	}

	// Which layers and projects are visible depends on who is logged in
	let lastUserId: number | null = null;
	$effect(() => {
		const userId = $authStore.user?.id ?? null;
		if (userId !== lastUserId) {
			lastUserId = userId;
			configStore.recheckAccess();
		}
	});

	// Initialize from config
	onMount(() => {
		const defaultOpen = $configStore.app?.sidebar?.defaultOpen ?? true;
		sidebarStore.initialize(defaultOpen);

		// Ask the backend who is logged in when arriving and when the tab regains
		// focus (e.g. after logging in or out on /admin or in another tab).
		authStore.refresh();
		const refresh = () => authStore.refresh();
		window.addEventListener('focus', refresh);
		window.addEventListener('pageshow', refresh);
		return () => {
			window.removeEventListener('focus', refresh);
			window.removeEventListener('pageshow', refresh);
		};
	});
</script>

<div class="sidebar-wrapper" class:open={$sidebarIsOpen}>
	<!-- Header card -->
	<div class="sidebar-card header-card">
		<header class="sidebar-header">
			<a href={headerLogoLink} target="_blank" rel="noopener noreferrer" class="logo-link">
				<img src="/img/logo_BIE.svg" alt="Bielefeld Logo" class="logo" />
			</a>
			<div class="title-section">
				<h1 class="title">{title}</h1>
				<a href={headerLogoLink} target="_blank" rel="noopener noreferrer" class="header-link">
					Geoportal Bielefeld
				</a>
			</div>
		</header>
		{#if showSearch}
			<SearchBox embedded={true} />
		{/if}
	</div>

	<!-- Body area: transparent, holds sliding panels -->
	<div class="body-area">
		<!-- Main panel (transparent wrapper for slide transition) -->
		<div class="main-panel" class:hidden={showSecondary}>
			<div class="sidebar-card content-card">
				<div class="scrollable">
					{#if showBackgroundSelection}
						<BackgroundSelection />
					{/if}
					<OverlaySelection />
					{#if showLegend}
						<Legend />
					{/if}
				</div>
			</div>
			<div class="sidebar-card footer-card">
				{#if showPrintButton || showDrawButton || showAlkisButton}
					<div class="action-row">
						{#if showPrintButton}
							<button class="action-btn" onclick={handleOpenPrint} data-tour="print-btn">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
									<polyline points="6 9 6 2 18 2 18 9"></polyline>
									<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
									<rect x="6" y="14" width="12" height="8"></rect>
								</svg>
								Drucken
							</button>
						{/if}
						{#if showDrawButton}
							<button class="action-btn" onclick={handleOpenDraw} data-tour="draw-btn">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
									<path d="M12 20h9"></path>
									<path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
								</svg>
								Zeichnen
							</button>
						{/if}
						{#if showAlkisButton}
							<button class="action-btn" onclick={() => sidebarStore.showAlkis()} title="Flurstücke (ALKIS)">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
									<path d="M3 7l6-3 6 3 6-3v13l-6 3-6-3-6 3z"></path>
									<path d="M9 4v13"></path>
									<path d="M15 7v13"></path>
								</svg>
								ALKIS
							</button>
						{/if}
					</div>
				{/if}
				<div class="footer-links">
					{#if $siteInfo}
						<a href={$siteInfo.termsUrl} target="_blank" rel="noopener noreferrer">
							Nutzungsbedingungen
						</a>
					{/if}
					{#if showHelp}
						<button class="help-link" onclick={() => helpStore.start()} title="Hilfe-Tour starten">
							Hilfe
						</button>
					{/if}
					{#if mailtoHref}
						<a href={mailtoHref} class="email-link" title="Feedback senden">
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path>
								<polyline points="22,6 12,13 2,6"></polyline>
							</svg>
						</a>
					{/if}
				</div>
				{#if showLogin}
					{#if $isLoggedIn}
						<!-- Icons as in the admin sidebar (backend/munimap/admin/templates/admin_index.html) -->
						<div class="login-status">
							<div class="login-line">
								<span class="login-user">
									<svg viewBox="0 0 16 16" class="icon">
										<path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 1c-3 0-6 1.5-6 4v1h12v-1c0-2.5-3-4-6-4z" />
									</svg>
									<span class="login-name">Angemeldet als: {$userName}</span>
								</span>
								<button type="button" class="logout-link" onclick={handleLogout}>
									<svg viewBox="0 0 16 16" class="icon">
										<path d="M6 2h5v2H8v8h3v2H6V2zm6 3l3 3-3 3V9H9V7h3V5z" />
									</svg>Abmelden
								</button>
							</div>
							<div class="login-actions">
								<a href="/projects">
									<svg viewBox="0 0 16 16" class="icon">
										<path d="M2 3h2v2H2V3zm4 0h8v2H6V3zM2 7h2v2H2V7zm4 0h8v2H6V7zm-4 4h2v2H2v-2zm4 0h8v2H6v-2z" />
									</svg>Projektliste
								</a>
								<a href="/password/change" target="_blank" rel="noopener">
									<svg viewBox="0 0 16 16" class="icon">
										<path d="M10.5 1a4.5 4.5 0 0 0-4.3 5.8L1 12v3h3v-2h2v-2h2l1.2-1.2A4.5 4.5 0 1 0 10.5 1zm1 2.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z" />
									</svg>Passwort ändern
								</a>
								{#if $isAdmin}
									<a href="/admin/">
										<svg viewBox="0 0 16 16" class="icon">
											<path d="M14 9V7l-1.8-.4a4.5 4.5 0 0 0-.5-1.2l1-1.5-1.4-1.4-1.5 1a4.5 4.5 0 0 0-1.2-.5L8.2 1H6.8l-.4 1.8a4.5 4.5 0 0 0-1.2.5l-1.5-1-1.4 1.4 1 1.5a4.5 4.5 0 0 0-.5 1.2L1 7v2l1.8.4c.1.4.3.8.5 1.2l-1 1.5 1.4 1.4 1.5-1c.4.2.8.4 1.2.5l.4 1.8h2l.4-1.8c.4-.1.8-.3 1.2-.5l1.5 1 1.4-1.4-1-1.5c.2-.4.4-.8.5-1.2L14 9zM7.5 10a2 2 0 1 1 0-4 2 2 0 0 1 0 4z" />
										</svg>Administration
									</a>
								{/if}
							</div>
						</div>
					{:else}
						<button type="button" class="login-btn" onclick={() => (showLoginModal = true)}>
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
								<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path>
								<polyline points="10 17 15 12 10 7"></polyline>
								<line x1="15" y1="12" x2="3" y2="12"></line>
							</svg>
							Login
						</button>
					{/if}
				{/if}
			</div>
		</div>

		<!-- Secondary panels (slide in from right, auto-height) -->
		<div class="sidebar-card secondary-panel" class:visible={$sidebarShowCatalog}>
			<Catalog />
		</div>
		<div class="sidebar-card secondary-panel" class:visible={$sidebarShowPrint}>
			<Print />
		</div>
		<div class="sidebar-card secondary-panel" class:visible={$sidebarShowDraw}>
			<Draw />
		</div>
		{#if showAlkisButton}
			<div class="sidebar-card secondary-panel" class:visible={$sidebarShowAlkis}>
				<Alkis />
			</div>
		{/if}
	</div>
</div>

{#if showLoginModal}
	<LoginModal onClose={() => (showLoginModal = false)} />
{/if}

<style>
	.sidebar-wrapper {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: var(--sidebar-width);
		padding: 10px;
		z-index: 15;
		display: flex;
		flex-direction: column;
		gap: 10px;
		pointer-events: none;
		transform: translateX(-100%);
		transition: transform 0.3s ease;
	}

	.sidebar-wrapper.open {
		transform: translateX(0);
	}

	/* For small viewport height, the whole sidebar becomes scrollable */
	@media screen and (height < 470px) {

		.sidebar-wrapper.open {
			pointer-events: auto;
			overflow-y: scroll;
			padding-right: 0;
			width: calc(var(--sidebar-width) - 10px);
		}

		/* Custom scrollbar — matches .scrollable */
		.sidebar-wrapper::-webkit-scrollbar {
			width: 8px;
		}

		.sidebar-wrapper::-webkit-scrollbar-track {
			background: #f0f0f0;
		}

		.sidebar-wrapper::-webkit-scrollbar-thumb {
			background: #ccc;
			border-radius: 4px;
		}

		.sidebar-wrapper::-webkit-scrollbar-thumb:hover {
			background: #aaa;
		}
	}

	/* Cards */
	.sidebar-card {
		background: white;
		border-radius: 12px;
		box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
		overflow: hidden;
		pointer-events: auto;
		z-index: 10;
	}

	/* Header card: allow search results to overflow */
	.header-card {
		flex-shrink: 0;
		overflow: visible;
		border-top-right-radius: 0;
	}

	.sidebar-header {
		--logo-width: 36px;
		--logo-color: #e30613;
		display: flex;
		align-items: flex-end;
		gap: calc(var(--logo-width) / 2);
		padding: calc(var(--logo-width) / 3);
		color: var(--logo-color);
	}

	.logo-link {
		flex-shrink: 0;
	}

	.logo {
		width: var(--logo-width);
		height: auto;
	}

	.title-section {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.title {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
		color: var(--logo-color);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.header-link {
		font-size: 16px;
		color: var(--logo-color);
		text-decoration: none;
		transition: color 0.15s;
	}

	.header-link:hover {
		text-decoration: underline;
	}

	/* Body area: transparent container for sliding panels */
	.body-area {
		flex: 1;
		position: relative;
		min-height: 350px;
		overflow: hidden;
		z-index: 1;
	}

	/* Main panel: transparent wrapper for slide transition */
	.main-panel {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
		transition: transform 0.3s ease;
		/* No background — map shows through gap between content and footer */
	}

	.main-panel.hidden {
		transform: translateX(-100%);
		pointer-events: none;
	}

	/* Content card: sizes to content, scrolls when it reaches the footer */
	.content-card {
		flex: 0 1 auto;
		min-height: 200px;
		display: flex;
		flex-direction: column;
	}

	/* Footer card: pushed to bottom */
	.footer-card {
		margin-top: auto;
		flex-shrink: 0;
		padding: 12px 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.scrollable {
		flex: 1;
		overflow-y: auto;
		overflow-x: hidden;
	}

	/* Custom scrollbar */
	.scrollable::-webkit-scrollbar {
		width: 8px;
	}

	.scrollable::-webkit-scrollbar-track {
		background: #f0f0f0;
	}

	.scrollable::-webkit-scrollbar-thumb {
		background: #ccc;
		border-radius: 4px;
	}

	.scrollable::-webkit-scrollbar-thumb:hover {
		background: #aaa;
	}

	.action-row {
		display: flex;
		gap: 8px;
		justify-content: center;
	}

	.action-btn {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 8px 10px;
		background: #2196f3;
		border: none;
		border-radius: 4px;
		font-size: 13px;
		font-weight: 500;
		color: white;
		cursor: pointer;
		transition: background-color 0.15s;
	}

	.action-btn:hover {
		background: #1976d2;
	}

	.action-btn svg {
		width: 16px;
		height: 16px;
	}

	.footer-links {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.footer-links a,
	.help-link {
		font-size: 12px;
		color: #666;
		text-decoration: none;
		transition: color 0.15s;
	}

	.help-link {
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
	}

	.footer-links a:hover,
	.help-link:hover {
		color: #E2001A;
		text-decoration: underline;
	}

	.email-link {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border-radius: 4px;
		transition: background-color 0.15s;
	}

	.email-link:hover {
		background: #e0e0e0;
		text-decoration: none !important;
	}

	.email-link svg {
		width: 18px;
		height: 18px;
	}

	.login-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 8px 16px;
		background: #fff;
		border: 1px solid #b0b0b0;
		border-radius: 4px;
		font-size: 13px;
		color: #333;
		text-decoration: none;
		cursor: pointer;
		transition:
			background-color 0.15s,
			border-color 0.15s;
	}

	.login-btn:hover {
		background: #f5f5f5;
		border-color: #777;
		text-decoration: none;
	}

	.login-btn svg {
		width: 16px;
		height: 16px;
	}

	.login-status {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12px;
	}

	.login-line {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.login-user {
		display: flex;
		align-items: center;
		min-width: 0;
	}

	/* Long names shorten rather than push „Abmelden" off the line */
	.login-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.login-status .icon {
		width: 12px;
		height: 12px;
		margin-right: 4px;
		flex-shrink: 0;
		vertical-align: -0.125em;
		fill: currentColor;
	}

	.logout-link {
		flex-shrink: 0;
		white-space: nowrap;
	}

	.login-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 2px 12px;
	}

	.login-actions a,
	.logout-link {
		font-size: 12px;
		color: #1976d2;
		text-decoration: none;
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
		transition: color 0.15s;
	}

	.login-actions a:hover,
	.logout-link:hover {
		color: #e2001a;
		text-decoration: underline;
	}

	/* Secondary panels: auto-height, slide from right */
	.secondary-panel {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		max-height: 100%;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		transform: translateX(100%);
		transition: transform 0.3s ease;
		pointer-events: none;
		box-shadow: none;
	}

	.secondary-panel.visible {
		transform: translateX(0);
		pointer-events: auto;
		box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
	}
</style>
