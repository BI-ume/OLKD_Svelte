<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { mapStore, mapReady } from '$lib/stores/mapStore';
	import { alkisStore } from '$lib/stores/alkisStore';

	let unsubscribe: (() => void) | null = null;

	onMount(() => {
		unsubscribe = mapReady.subscribe((ready) => {
			if (ready) {
				const map = mapStore.getMap();
				if (map) {
					alkisStore.initialize(map);
				}
			}
		});
	});

	onDestroy(() => {
		unsubscribe?.();
		alkisStore.destroy();
	});
</script>
