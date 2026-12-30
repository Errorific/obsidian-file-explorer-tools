import { describe, expect, it, vi } from 'vitest';
import {
	createExplorerAdapter,
	type RenderObserverFactory,
} from './adapter';

interface FakeItem {
	collapsed?: boolean;
	el?: unknown;
	file: { path: string };
	setCollapsed?: ReturnType<typeof vi.fn>;
}

function createView() {
	const fileItem: FakeItem = { file: { path: 'Welcome.md' } };
	const folderItem: FakeItem = {
		collapsed: true,
		file: { path: 'Projects' },
		setCollapsed: vi.fn(function (this: FakeItem, collapsed: boolean) {
			this.collapsed = collapsed;
		}),
	};
	const selected = new Set<FakeItem>();
	const toolbarElement = {
		classList: { toggle: vi.fn() },
		remove: vi.fn(),
		setAttribute: vi.fn(),
	};
	let toolbarCallback: ((event: MouseEvent) => unknown) | null = null;
	const view = {
		addAction: vi.fn(
			(
				_icon: string,
				_title: string,
				callback: (event: MouseEvent) => unknown,
			) => {
				toolbarCallback = callback;
				return toolbarElement;
			},
		),
		fileItems: {
			'Welcome.md': fileItem,
			Projects: folderItem,
		},
		getSortedFolderItems: vi.fn(
			(folder: { path?: string; children: unknown[] }) => [...folder.children],
		),
		navFileContainerEl: {
			nodeType: 1,
			getBoundingClientRect: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
		},
		sort: vi.fn(),
		sortOrder: 'alphabetical',
		tree: {
			clearSelectedDoms: vi.fn(() => selected.clear()),
			infinityScroll: {
				scrollIntoView: vi.fn(),
			},
			selectItem: vi.fn((item: FakeItem) => selected.add(item)),
			selectedDoms: selected,
			setFocusedItem: vi.fn(),
		},
	};

	return {
		fileItem,
		folderItem,
		selected,
		toolbarElement,
		triggerToolbar: () => toolbarCallback?.({} as MouseEvent),
		view,
	};
}

function createObserverFactory() {
	let callback: MutationCallback | null = null;
	const disconnect = vi.fn();
	const observe = vi.fn();
	const observer: MutationObserver = {
		disconnect,
		observe,
		takeRecords: vi.fn(() => []),
	};
	const factory: RenderObserverFactory = vi.fn(
		(nextCallback: MutationCallback) => {
			callback = nextCallback;
			return observer;
		},
	);
	return {
		disconnect,
		factory,
		observe,
		observer,
		trigger: () => callback?.([], observer),
	};
}

describe('createExplorerAdapter', () => {
	it('reports all expected explorer capabilities', () => {
		const { view } = createView();
		const adapter = createExplorerAdapter(view);

		expect(adapter.getCompatibilityReport()).toEqual({
			available: true,
			unavailableCapabilities: [],
			itemCount: 2,
			sortMode: 'alphabetical',
		});
		expect(adapter.getItems()).toEqual([
			{
				path: 'Welcome.md',
				folder: false,
				collapsed: null,
				selected: false,
			},
			{
				path: 'Projects',
				folder: true,
				collapsed: true,
				selected: false,
			},
		]);
	});

	it('reads the explorer focused item path', () => {
		const { fileItem, view } = createView();
		const tree = view.tree as typeof view.tree & {
			focusedItem?: FakeItem;
		};
		const adapter = createExplorerAdapter(view);

		expect(adapter.getFocusedPath()).toBeNull();
		tree.focusedItem = fileItem;
		expect(adapter.getFocusedPath()).toBe('Welcome.md');
	});

	it('reports incompatible structures without throwing', () => {
		const adapter = createExplorerAdapter({});

		expect(adapter.getCompatibilityReport()).toEqual({
			available: false,
			unavailableCapabilities: [
				'enumerate tree items',
				'observe explorer renders',
				'read core sort mode',
				'run core sorting',
				'apply custom sorting',
				'expand and collapse folders',
				'select items',
				'scroll to items',
				'add toolbar actions',
			],
			itemCount: 0,
			sortMode: null,
		});
		expect(adapter.getFocusedPath()).toBeNull();
		expect(adapter.getItems()).toEqual([]);
		expect(adapter.runOriginalSort()).toBe(false);
		expect(adapter.expand('Projects')).toBe(false);
		expect(adapter.collapse('Projects')).toBe(false);
		expect(adapter.select('Welcome.md')).toBe(false);
		expect(adapter.scrollTo('Welcome.md')).toBe(false);
	});

	it('sorts explorer item wrappers using their underlying vault items', () => {
		const { view } = createView();
		const folder = {
			path: 'Projects',
			children: [
				{
					path: 'Projects/Alpha.md',
					name: 'Alpha.md',
					stat: { ctime: 10, mtime: 10 },
				},
				{
					path: 'Projects/Folder',
					name: 'Folder',
					children: [],
				},
				{
					path: 'Projects/Zulu.md',
					name: 'Zulu.md',
					stat: { ctime: 20, mtime: 20 },
				},
			],
		};
		const wrappers = folder.children.map((file) => ({ file }));
		view.getSortedFolderItems.mockImplementation(() => wrappers);
		const adapter = createExplorerAdapter(view);

		const dispose = adapter.installSorting(() => ({
			mixFilesAndFolders: true,
			prefixPositions: new Map([['Zulu.md', 0]]),
			sortMode: 'name-ascending',
		}));

		expect(view.getSortedFolderItems(folder)).toEqual([
			wrappers[2],
			wrappers[0],
			wrappers[1],
		]);

		dispose?.();
		expect(view.getSortedFolderItems(folder)).toEqual(wrappers);
	});

	it('normalizes the vault root path before reading sorting options', () => {
		const { view } = createView();
		const folder = {
			path: '/',
			children: [
				{
					path: 'Alpha.md',
					name: 'Alpha.md',
					stat: { ctime: 10, mtime: 10 },
				},
				{
					path: 'Zulu.md',
					name: 'Zulu.md',
					stat: { ctime: 20, mtime: 20 },
				},
			],
		};
		const wrappers = folder.children.map((file) => ({ file }));
		view.getSortedFolderItems.mockImplementation(() => wrappers);
		const adapter = createExplorerAdapter(view);
		const getOptions = vi.fn((folderPath: string) => ({
			mixFilesAndFolders: true,
			prefixPositions: new Map(folderPath === '' ? [['Zulu.md', 0]] : []),
			sortMode: 'name-ascending' as const,
		}));
		adapter.installSorting(getOptions);

		expect(view.getSortedFolderItems(folder)).toEqual([
			wrappers[1],
			wrappers[0],
		]);
		expect(getOptions).toHaveBeenCalledWith('', 'alphabetical');
	});

	it('sorts files using their basenames', () => {
		const { view } = createView();
		const folder = {
			path: 'Projects',
			children: [
				{
					path: 'Projects/alpha 2.md',
					name: 'alpha 2.md',
					basename: 'alpha 2',
					stat: { ctime: 10, mtime: 10 },
				},
				{
					path: 'Projects/alpha.md',
					name: 'alpha.md',
					basename: 'alpha',
					stat: { ctime: 20, mtime: 20 },
				},
			],
		};
		const wrappers = folder.children.map((file) => ({ file }));
		view.getSortedFolderItems.mockImplementation(() => wrappers);
		const adapter = createExplorerAdapter(view);
		adapter.installSorting(() => ({
			mixFilesAndFolders: true,
			sortMode: 'name-ascending',
		}));

		expect(view.getSortedFolderItems(folder)).toEqual([wrappers[1], wrappers[0]]);
	});

	it('preserves native child sorting failures without synthesizing results', () => {
		const { view } = createView();
		const error = new Error('incompatible child sorting');
		view.getSortedFolderItems.mockImplementation(() => {
			throw error;
		});
		const adapter = createExplorerAdapter(view);
		adapter.installSorting(() => ({
			mixFilesAndFolders: false,
			sortMode: 'name-ascending',
		}));

		expect(() =>
			view.getSortedFolderItems({ path: '', children: [] }),
		).toThrow(error);
	});

	it('leaves native results unchanged when sorting metadata is unavailable', () => {
		const { view } = createView();
		const adapter = createExplorerAdapter(view);
		const children = [{ name: 'Missing path' }];
		adapter.installSorting(() => ({
			mixFilesAndFolders: false,
			sortMode: 'name-ascending',
		}));

		expect(view.getSortedFolderItems({ path: '', children })).toEqual(children);
	});

	it('runs the sort implementation captured during attachment', () => {
		const { view } = createView();
		const originalSort = view.sort;
		const adapter = createExplorerAdapter(view);
		view.sort = vi.fn();

		expect(adapter.runOriginalSort()).toBe(true);
		expect(originalSort).toHaveBeenCalledOnce();
		expect(view.sort).not.toHaveBeenCalled();
	});

	it('disables operations that throw without logging errors', () => {
		const { view } = createView();
		view.sort.mockImplementation(() => {
			throw new Error('incompatible sort');
		});
		const adapter = createExplorerAdapter(view);

		expect(adapter.runOriginalSort()).toBe(false);
		expect(adapter.getCompatibilityReport()).toEqual({
			available: false,
			unavailableCapabilities: ['run core sorting'],
			itemCount: 2,
			sortMode: 'alphabetical',
		});
	});

	it('disables navigation operations that throw', () => {
		const { folderItem, view } = createView();
		folderItem.setCollapsed = vi.fn(() => {
			throw new Error('incompatible collapse');
		});
		view.tree.clearSelectedDoms = vi.fn(() => {
			throw new Error('incompatible selection');
		});
		view.tree.infinityScroll.scrollIntoView = vi.fn(() => {
			throw new Error('incompatible scrolling');
		});
		const adapter = createExplorerAdapter(view);

		expect(adapter.expand('Projects')).toBe(false);
		expect(adapter.select('Welcome.md')).toBe(false);
		expect(adapter.scrollTo('Welcome.md')).toBe(false);
		expect(adapter.getCompatibilityReport().unavailableCapabilities).toEqual([
			'expand and collapse folders',
			'select items',
			'scroll to items',
		]);
	});

	it('detects whether an item is visible within the explorer viewport', () => {
		const { fileItem, view } = createView();
		view.navFileContainerEl = {
			nodeType: 1,
			getBoundingClientRect: () => ({ bottom: 500, left: 0, right: 300, top: 0 }),
		};
		const element = {
			classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
			getBoundingClientRect: () => ({ bottom: 120, left: 0, right: 300, top: 100 }),
			removeAttribute: vi.fn(),
			setAttribute: vi.fn(),
		};
		fileItem.el = element;
		const adapter = createExplorerAdapter(view);

		expect(adapter.isItemVisible('Welcome.md')).toBe(true);
		element.getBoundingClientRect = () => ({
			bottom: 620,
			left: 0,
			right: 300,
			top: 600,
		});
		expect(adapter.isItemVisible('Welcome.md')).toBe(false);
	});

	it('treats items without rendered elements as not visible', () => {
		const { view } = createView();
		const adapter = createExplorerAdapter(view);

		expect(adapter.isItemVisible('Welcome.md')).toBe(false);
		expect(adapter.isItemVisible('Missing.md')).toBe(false);
	});

	it('expands, collapses, selects, and scrolls to paths', () => {
		const { folderItem, selected, view } = createView();
		const adapter = createExplorerAdapter(view);

		expect(adapter.expand('Projects')).toBe(true);
		expect(folderItem.collapsed).toBe(false);
		expect(adapter.collapse('Projects')).toBe(true);
		expect(folderItem.collapsed).toBe(true);
		expect(folderItem.setCollapsed).toHaveBeenNthCalledWith(1, false, true);
		expect(folderItem.setCollapsed).toHaveBeenNthCalledWith(2, true, true);

		expect(adapter.select('Welcome.md')).toBe(true);
		expect(selected.has(view.fileItems['Welcome.md'])).toBe(true);
		expect(view.tree.setFocusedItem).toHaveBeenCalledWith(
			view.fileItems['Welcome.md'],
			true,
		);
		view.navFileContainerEl.getBoundingClientRect = () => ({
			bottom: 500,
			left: 0,
			right: 300,
			top: 0,
		});
		expect(adapter.scrollTo('Welcome.md')).toBe(true);
		expect(view.tree.infinityScroll.scrollIntoView).toHaveBeenCalledWith(
			view.fileItems['Welcome.md'],
			250,
		);
	});

	it('uses minimal scroll padding when viewport bounds are unavailable', () => {
		const { view } = createView();
		(
			view.navFileContainerEl as {
				getBoundingClientRect?: () => unknown;
			}
		).getBoundingClientRect = undefined;
		const adapter = createExplorerAdapter(view);

		expect(adapter.scrollTo('Welcome.md')).toBe(true);
		expect(view.tree.infinityScroll.scrollIntoView).toHaveBeenCalledWith(
			view.fileItems['Welcome.md'],
			4,
		);
	});

	it('updates item visibility through Folder Notes item elements', () => {
		const { view } = createView();
		const classes = new Set<string>();
		const element = {
			classList: {
				add: (name: string) => classes.add(name),
				remove: (name: string) => classes.delete(name),
				toggle: (name: string, enabled: boolean) =>
					enabled ? classes.add(name) : classes.delete(name),
			},
			setAttribute: vi.fn(),
			removeAttribute: vi.fn(),
		};
		(view.fileItems.Projects as FakeItem & { selfEl: unknown }).selfEl = element;
		const adapter = createExplorerAdapter(view);

		adapter.setItemsVisibility(() => ({
			hidden: true,
			showHidden: true,
			dimmed: true,
			marked: true,
		}));
		expect(classes).toEqual(
			new Set([
				'file-explorer-tools-hidden-revealed',
				'file-explorer-tools-hidden-marked',
			]),
		);
	});

	it('adds and removes toolbar actions', () => {
		const { toolbarElement, triggerToolbar, view } = createView();
		const adapter = createExplorerAdapter(view);
		const callback = vi.fn();

		const dispose = adapter.addToolbarAction({
			icon: 'wrench',
			title: 'Check compatibility',
			callback,
		});

		expect(view.addAction).toHaveBeenCalledWith(
			'wrench',
			'Check compatibility',
			expect.any(Function),
		);
		triggerToolbar();
		expect(callback).toHaveBeenCalledOnce();
		dispose?.();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('updates pressed state for toolbar toggles', () => {
		const { toolbarElement, triggerToolbar, view } = createView();
		const adapter = createExplorerAdapter(view);
		let pressed = false;

		adapter.addToolbarAction({
			icon: 'list-ordered',
			title: 'Toggle force global sorting',
			callback: () => {
				pressed = !pressed;
			},
			getPressed: () => pressed,
		});

		expect(toolbarElement.classList.toggle).toHaveBeenCalledWith(
			'is-active',
			false,
		);
		expect(toolbarElement.setAttribute).toHaveBeenCalledWith(
			'aria-pressed',
			'false',
		);
		triggerToolbar();
		expect(toolbarElement.setAttribute).toHaveBeenLastCalledWith(
			'aria-pressed',
			'true',
		);
		expect(toolbarElement.classList.toggle).toHaveBeenLastCalledWith(
			'is-active',
			true,
		);
	});

	it('removes toolbar actions when pressed-state initialization fails', () => {
		const { toolbarElement, view } = createView();
		const adapter = createExplorerAdapter(view);

		expect(
			adapter.addToolbarAction({
				icon: 'list-ordered',
				title: 'Toggle force global sorting',
				callback: vi.fn(),
				getPressed: () => {
					throw new Error('pressed state unavailable');
				},
			}),
		).toBeNull();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('rejects toolbar actions without a removable element', () => {
		const { view } = createView();
		const adapter = createExplorerAdapter({
			...view,
			addAction: vi.fn(() => undefined),
		});

		expect(
			adapter.addToolbarAction({
				icon: 'wrench',
				title: 'Check compatibility',
				callback: vi.fn(),
			}),
		).toBeNull();
		expect(adapter.getCompatibilityReport().unavailableCapabilities).toEqual([
			'add toolbar actions',
		]);
	});

	it('uses the file explorer internal toolbar instead of view header actions', () => {
		const { toolbarElement, view } = createView();
		const addNavButton = vi.fn(() => toolbarElement);
		const addAction = vi.fn(() => toolbarElement);
		const adapter = createExplorerAdapter({
			...view,
			addAction,
			headerDom: { addNavButton },
		});
		const callback = vi.fn();

		const dispose = adapter.addToolbarAction({
			icon: 'wrench',
			title: 'Check compatibility',
			callback,
		});

		expect(addNavButton).toHaveBeenCalledWith(
			'wrench',
			'Check compatibility',
			expect.any(Function),
		);
		expect(addAction).not.toHaveBeenCalled();
		dispose?.();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('uses the internal toolbar when view header actions are unavailable', () => {
		const { toolbarElement, view } = createView();
		const addNavButton = vi.fn(() => toolbarElement);
		const adapter = createExplorerAdapter({
			...view,
			addAction: undefined,
			headerDom: { addNavButton },
		});
		const callback = vi.fn();

		const dispose = adapter.addToolbarAction({
			icon: 'wrench',
			title: 'Check compatibility',
			callback,
		});

		expect(addNavButton).toHaveBeenCalledWith(
			'wrench',
			'Check compatibility',
			expect.any(Function),
		);
		dispose?.();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('falls back to view header actions when the internal toolbar is unavailable', () => {
		const { toolbarElement, view } = createView();
		const adapter = createExplorerAdapter({
			...view,
			headerDom: undefined,
		});
		const callback = vi.fn();

		const dispose = adapter.addToolbarAction({
			icon: 'wrench',
			title: 'Check compatibility',
			callback,
		});

		expect(view.addAction).toHaveBeenCalledWith(
			'wrench',
			'Check compatibility',
			expect.any(Function),
		);
		dispose?.();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('falls back to view header actions when the internal toolbar has no addNavButton', () => {
		const { toolbarElement, view } = createView();
		const adapter = createExplorerAdapter({
			...view,
			headerDom: {},
		});
		const callback = vi.fn();

		const dispose = adapter.addToolbarAction({
			icon: 'wrench',
			title: 'Check compatibility',
			callback,
		});

		expect(view.addAction).toHaveBeenCalledWith(
			'wrench',
			'Check compatibility',
			expect.any(Function),
		);
		dispose?.();
		expect(toolbarElement.remove).toHaveBeenCalledOnce();
	});

	it('rejects render observers that cannot attach', () => {
		const { view } = createView();
		const adapter = createExplorerAdapter(view, () => {
			throw new Error('incompatible observer');
		});

		expect(adapter.observeRenders(vi.fn())).toBeNull();
		expect(adapter.getCompatibilityReport().unavailableCapabilities).toEqual([
			'observe explorer renders',
		]);
	});

	it('observes explorer renders and disconnects the observer', () => {
		const { view } = createView();
		const { disconnect, factory, observe, trigger } =
			createObserverFactory();
		const adapter = createExplorerAdapter(view, factory);
		const callback = vi.fn();

		const dispose = adapter.observeRenders(callback);

		expect(factory).toHaveBeenCalledWith(callback);
		expect(observe).toHaveBeenCalledWith(
			view.navFileContainerEl,
			{ childList: true, subtree: true },
		);
		trigger();
		expect(callback).toHaveBeenCalledOnce();
		dispose?.();
		expect(disconnect).toHaveBeenCalledOnce();
	});
});
