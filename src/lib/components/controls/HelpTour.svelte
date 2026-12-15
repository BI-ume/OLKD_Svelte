<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { helpStore, helpIsActive, helpWelcomeOpen } from '$lib/stores/helpStore';
	import { sidebarStore } from '$lib/stores/sidebarStore';
	import { tourSteps } from '$lib/stores/configStore';
	import type { TourStep } from '$lib/layers/types';
    import { fade, fly, slide } from 'svelte/transition';

	function findTarget(target: string): HTMLElement | null {
		return document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`);
	}

	// Steps whose control this app does not show (e.g. ALKIS switched off) are left out
	let steps = $state<TourStep[]>([]);
	let total = $derived(steps.length);
	let tourRunning = false;

	let spotlightStyle = $state('');
	let cardStyle = $state('');
	let hasSpotlight = $state(false);

	let welcomeStartBtn = $state<HTMLButtonElement>();

	$effect(() => {
		welcomeStartBtn?.focus();
	});

	$effect(() => {
		if ($helpIsActive) {
			sidebarStore.open();
			if (!tourRunning) {
				tourRunning = true;
				const available = $tourSteps.filter((s) => !s.target || findTarget(s.target));
				steps = available;
				if (available.length === 0) {
					helpStore.end();
					return;
				}
				if ($helpStore.currentStep >= available.length) helpStore.goToStep(0);
			}
			const step = $helpStore.currentStep;
			updatePositions(step);
		} else {
			tourRunning = false;
			hasSpotlight = false;
		}
	});

	async function updatePositions(stepIndex: number) {
		await tick();

		const target = steps[stepIndex]?.target;
		const el = target ? findTarget(target) : null;
		const cardW = Math.min(460, window.innerWidth - 32);

		if (!el) {
			hasSpotlight = false;
			const left = window.innerWidth / 2 - cardW / 2;
			cardStyle = `bottom: 24px; left: ${left}px; width: ${cardW}px`;
			return;
		}

		// Scroll element into view inside its scroll container
		el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
		await new Promise((r) => setTimeout(r, 350));

		const rect = el.getBoundingClientRect();
		const pad = 8;
		spotlightStyle = `top:${rect.top - pad}px;left:${rect.left - pad}px;width:${rect.width + pad * 2}px;height:${rect.height + pad * 2}px`;
		hasSpotlight = true;

		// Position card: prefer below, then above, then bottom of viewport
		const margin = 12;
		const cardH = 270;
		const vpH = window.innerHeight;
		const vpW = window.innerWidth;

		let cardTop: number;
		const spaceBelow = vpH - rect.bottom - pad - margin;
		const spaceAbove = rect.top - pad - margin;

		if (spaceBelow >= cardH) {
			cardTop = rect.bottom + pad + margin;
		} else if (spaceAbove >= cardH) {
			cardTop = rect.top - pad - margin - cardH;
		} else {
			// Neither fits cleanly — place below anyway, card may overlap slightly
			cardTop = Math.max(margin, Math.min(rect.bottom + pad + margin, vpH - cardH - margin));
		}

		// Center card on target element, clamped to viewport
		let cardLeft = rect.left + rect.width / 2 - cardW / 2;
		cardLeft = Math.max(margin, Math.min(cardLeft, vpW - cardW - margin));

		cardStyle = `top:${cardTop}px;left:${cardLeft}px;width:${cardW}px`;
	}

	function handleKeydown(e: KeyboardEvent) {
		if ($helpWelcomeOpen) {
			if (e.key === 'Escape') helpStore.decline();
			return;
		}
		if (!$helpIsActive) return;
		if (e.key === 'Escape') {
			helpStore.end();
		} else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
			e.preventDefault();
			helpStore.next(total);
		} else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
			e.preventDefault();
			helpStore.prev();
		}
	}

	onMount(() => {
		window.addEventListener('keydown', handleKeydown);
		return () => window.removeEventListener('keydown', handleKeydown);
	});
</script>

{#if $helpWelcomeOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events (Escape is handled globally) -->
	<div
		class="tour-overlay no-spotlight"
		role="presentation"
		onclick={() => helpStore.decline()}
		transition:fade
	></div>

	<div
		class="welcome-card"
		role="dialog"
		aria-modal="true"
		aria-labelledby="tour-welcome-title"
		transition:fade
	>
		<h3 id="tour-welcome-title" class="step-title">Willkommen im bielefeldGEOCLIENT!</h3>
		<p class="step-desc">
			Möchten Sie die wichtigsten Funktionen in einer kurzen Tour kennenlernen?
		</p>
		<p class="step-desc">
			Die Tour können Sie jederzeit über „Hilfe" in der Seitenleiste starten.
		</p>
		<div class="card-footer">
			<button class="nav-btn" onclick={() => helpStore.decline()}>Nein, danke</button>
			<button class="nav-btn primary" bind:this={welcomeStartBtn} onclick={() => helpStore.start()}>
				Tour starten
			</button>
		</div>
	</div>
{/if}

{#if $helpIsActive && steps[$helpStore.currentStep]}
	{@const step = steps[$helpStore.currentStep]}

	<!-- Full-screen blocker (prevents map interaction) -->
	<div 
		class="tour-overlay"
		class:no-spotlight={!hasSpotlight}
		role="presentation"
		transition:fade
	></div>

	<!-- Spotlight cutout -->
	{#if hasSpotlight}
		<div class="tour-spotlight" style={spotlightStyle}></div>
	{/if}

	<!-- Step card -->
	{#if cardStyle}
		<div
			class="tour-card"
			style={cardStyle}
			role="dialog"
			aria-modal="true"
			aria-label="Hilfe: {step.title}"
			transition:fly|global={{x: -500}}
		>
			<!-- Table of contents panel -->
			{#if $helpStore.tocOpen}
				<div class="toc-panel" transition:slide={{axis: 'x'}}>
					<div class="toc-title">Inhaltsverzeichnis</div>
					<ul class="toc-list">
						{#each steps as s, i}
							<li>
								<button
									class="toc-item"
									class:active={i === $helpStore.currentStep}
									onclick={() => helpStore.goToStep(i)}
								>
									<span class="toc-num">{i + 1}</span>
									{s.title}
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}

			<!-- Main content -->
			<div class="card-main">
				<div class="card-header">
					<button
						class="toc-btn"
						class:active={$helpStore.tocOpen}
						onclick={() => helpStore.toggleToc()}
						title="Inhaltsverzeichnis"
						aria-label="Inhaltsverzeichnis"
						aria-expanded={$helpStore.tocOpen}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<line x1="3" y1="6" x2="21" y2="6"></line>
							<line x1="3" y1="12" x2="15" y2="12"></line>
							<line x1="3" y1="18" x2="18" y2="18"></line>
						</svg>
					</button>
					<span class="step-counter">Schritt {$helpStore.currentStep + 1} von {total}</span>
					<button class="close-btn" onclick={() => helpStore.end()} aria-label="Tour beenden">
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>

				<h3 class="step-title">{step.title}</h3>
				<p class="step-desc">{step.description}</p>

				<div class="card-footer">
					<button
						class="nav-btn"
						onclick={() => helpStore.prev()}
						disabled={$helpStore.currentStep === 0}
						aria-label="Vorheriger Schritt"
					>
						← Zurück
					</button>
					<div class="step-dots">
						{#each steps as _, i}
							<button
								class="dot"
								class:active={i === $helpStore.currentStep}
								onclick={() => helpStore.goToStep(i)}
								aria-label="Zu Schritt {i + 1}"
							></button>
						{/each}
					</div>
					{#if $helpStore.currentStep < total - 1}
						<button
							class="nav-btn primary"
							onclick={() => helpStore.next(total)}
							aria-label="Nächster Schritt"
						>
							Weiter →
						</button>
					{:else}
						<button class="nav-btn primary" onclick={() => helpStore.end()}>Fertig ✓</button>
					{/if}
				</div>
			</div>
		</div>
	{/if}
{/if}

<style>
	/* Overlay: blocks all pointer events on the map */
	.tour-overlay {
		position: fixed;
		inset: 0;
		z-index: 9990;
		pointer-events: all;
		background: transparent;
	}

	.tour-overlay.no-spotlight {
		background: rgba(0, 0, 0, 0.65);
	}

	/* Spotlight: transparent box whose box-shadow darkens everything else */
	.tour-spotlight {
		position: fixed;
		z-index: 9991;
		border-radius: 6px;
		pointer-events: none;
		box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.65);
		outline: 2px solid rgba(255, 255, 255, 0.6);
		transition:
			top 0.3s ease,
			left 0.3s ease,
			width 0.3s ease,
			height 0.3s ease;
	}

	/* Step card */
	.tour-card {
		position: fixed;
		z-index: 9992;
		display: flex;
		background: white;
		border-radius: 10px;
		box-shadow:
			0 8px 32px rgba(0, 0, 0, 0.3),
			0 2px 8px rgba(0, 0, 0, 0.15);
		overflow: hidden;
		transition:
			top 0.3s ease,
			left 0.3s ease,
			bottom 0.3s ease;
		height: 270px;
	}

	/* First-visit welcome dialog */
	.welcome-card {
		position: fixed;
		z-index: 9992;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		width: min(420px, calc(100vw - 32px));
		background: white;
		border-radius: 10px;
		box-shadow:
			0 8px 32px rgba(0, 0, 0, 0.3),
			0 2px 8px rgba(0, 0, 0, 0.15);
		padding-top: 6px;
	}

	/* ToC panel */
	.toc-panel {
		width: 160px;
		flex-shrink: 0;
		border-right: 1px solid #e8e8e8;
		background: #f8f9fa;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.toc-title {
		padding: 12px 12px 8px;
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: #888;
		border-bottom: 1px solid #e8e8e8;
		flex-shrink: 0;
	}

	.toc-list {
		list-style: none;
		margin: 0;
		padding: 4px 0;
		overflow-y: auto;
		flex: 1;
	}

	.toc-item {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 6px 12px;
		background: none;
		border: none;
		font-size: 12px;
		color: #555;
		cursor: pointer;
		text-align: left;
		transition: background-color 0.1s;
		line-height: 1.3;
	}

	.toc-item:hover {
		background: #efefef;
		color: #222;
	}

	.toc-item.active {
		background: #e3f2fd;
		color: #1565c0;
		font-weight: 500;
	}

	.toc-num {
		font-size: 10px;
		color: #aaa;
		width: 14px;
		flex-shrink: 0;
		text-align: right;
	}

	.toc-item.active .toc-num {
		color: #1565c0;
	}

	/* Main content */
	.card-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.card-header {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px 8px;
		border-bottom: 1px solid #f0f0f0;
	}

	.toc-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		flex-shrink: 0;
		background: none;
		border: 1px solid #e0e0e0;
		border-radius: 4px;
		cursor: pointer;
		color: #666;
		transition: background-color 0.15s, color 0.15s;
	}

	.toc-btn:hover,
	.toc-btn.active {
		background: #e3f2fd;
		color: #1565c0;
		border-color: #90caf9;
	}

	.toc-btn svg {
		width: 14px;
		height: 14px;
	}

	.step-counter {
		flex: 1;
		font-size: 12px;
		color: #888;
		text-align: center;
	}

	.close-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		flex-shrink: 0;
		background: none;
		border: 1px solid #e0e0e0;
		border-radius: 4px;
		cursor: pointer;
		color: #666;
		transition: background-color 0.15s, color 0.15s;
	}

	.close-btn:hover {
		background: #fce4e4;
		color: #c62828;
		border-color: #ef9a9a;
	}

	.close-btn svg {
		width: 14px;
		height: 14px;
	}

	.step-title {
		margin: 0;
		padding: 12px 16px 4px;
		font-size: 16px;
		font-weight: 600;
		color: #1a1a1a;
	}

	.step-desc {
		margin: 0;
		padding: 4px 16px 12px;
		font-size: 13px;
		color: #444;
		line-height: 1.55;
		overflow-y: auto;
		flex: 1;
	}

	.card-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 12px;
		border-top: 1px solid #f0f0f0;
		flex-shrink: 0;
	}

	.nav-btn {
		padding: 6px 14px;
		background: #f5f5f5;
		border: 1px solid #ddd;
		border-radius: 4px;
		font-size: 13px;
		color: #444;
		cursor: pointer;
		transition: background-color 0.15s;
		white-space: nowrap;
	}

	.nav-btn:hover:not(:disabled) {
		background: #e8e8e8;
	}

	.nav-btn:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}

	.nav-btn.primary {
		background: #1976d2;
		border-color: #1565c0;
		color: white;
	}

	.nav-btn.primary:hover {
		background: #1565c0;
	}

	/* Step progress dots */
	.step-dots {
		display: flex;
		gap: 5px;
		flex-wrap: wrap;
		justify-content: center;
		flex: 1;
	}

	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #ddd;
		border: none;
		padding: 0;
		cursor: pointer;
		transition: background-color 0.15s, transform 0.15s;
	}

	.dot:hover {
		background: #aaa;
		transform: scale(1.3);
	}

	.dot.active {
		background: #1976d2;
		transform: scale(1.2);
	}
</style>
