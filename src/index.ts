import joplin from 'api';
import {
	MenuItemLocation,
	SettingItemType,
	ToastType,
	ToolbarButtonLocation,
} from 'api/types';
import {
	buildTagSuggestionMessages,
	classifySuggestions,
	extractSelectedTags,
	normalizeTag,
	parseTagSuggestions,
	renderReviewDialogHtml,
	TagInfo,
} from './taggerCore';

const SETTING_SECTION = 'aiSmartTagger';
const SETTING_MAX_TAGS = 'maxTags';
const SETTING_USE_SEMANTIC = 'useSemanticNeighbors';
const COMMAND_NAME = 'aiTagger.suggestTags';

async function fetchAllTags(): Promise<TagInfo[]> {
	const tags: TagInfo[] = [];
	let page = 1;
	while (true) {
		const res = await joplin.data.get(['tags'], { fields: ['id', 'title'], page });
		for (const item of res.items || []) {
			tags.push({ id: item.id, title: item.title });
		}
		if (!res.has_more) break;
		page += 1;
	}
	return tags;
}

async function fetchNoteTags(noteId: string): Promise<TagInfo[]> {
	const tags: TagInfo[] = [];
	let page = 1;
	while (true) {
		const res = await joplin.data.get(['notes', noteId, 'tags'], { fields: ['id', 'title'], page });
		for (const item of res.items || []) {
			tags.push({ id: item.id, title: item.title });
		}
		if (!res.has_more) break;
		page += 1;
	}
	return tags;
}

async function collectRelatedNoteTags(noteId: string): Promise<string[]> {
	try {
		const results = await joplin.ai.search({
			query: { noteId },
			relevance: 'normal',
		});
		const neighborIds = Array.from(
			new Set(results.map((r) => r.noteId).filter((id) => id && id !== noteId)),
		).slice(0, 5);

		const counts = new Map<string, number>();
		for (const id of neighborIds) {
			const neighborTags = await fetchNoteTags(id);
			for (const tag of neighborTags) {
				const key = normalizeTag(tag.title);
				if (key) counts.set(key, (counts.get(key) || 0) + 1);
			}
		}

		return Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1])
			.map(([name]) => name);
	} catch {
		// Semantic search is optional; continue with just the note content and vault tags.
		return [];
	}
}

async function suggestAndApplyTags(dialogHandle: string): Promise<void> {
	const note = await joplin.workspace.selectedNote();
	if (!note) {
		await joplin.views.dialogs.showToast({
			message: 'AI Smart Tagger: Select a note first.',
			type: ToastType.Info,
		});
		return;
	}

	const maxTags = (await joplin.settings.value(SETTING_MAX_TAGS)) as number;
	const useSemantic = (await joplin.settings.value(SETTING_USE_SEMANTIC)) as boolean;

	const [allTags, attachedTags] = await Promise.all([
		fetchAllTags(),
		fetchNoteTags(note.id),
	]);
	const relatedTags = useSemantic ? await collectRelatedNoteTags(note.id) : [];

	let replyText: string;
	try {
		const messages = buildTagSuggestionMessages(
			note.title || '',
			note.body || '',
			allTags.map((t) => t.title),
			relatedTags,
			maxTags,
		);
		const reply = await joplin.ai.chat(messages, { temperature: 0.2 });
		replyText = reply.text;
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		await joplin.views.dialogs.showToast({
			message: `AI Smart Tagger: ${detail}. Check Settings -> AI.`,
			type: ToastType.Error,
			duration: 6000,
		});
		return;
	}

	const suggestions = parseTagSuggestions(
		replyText,
		maxTags,
		attachedTags.map((t) => t.title),
	);
	if (!suggestions.length) {
		await joplin.views.dialogs.showToast({
			message: 'AI Smart Tagger: No new tags suggested for this note.',
			type: ToastType.Info,
		});
		return;
	}

	const classified = classifySuggestions(suggestions, allTags);
	await joplin.views.dialogs.setHtml(
		dialogHandle,
		renderReviewDialogHtml(note.title || '', classified),
	);
	const result = await joplin.views.dialogs.open(dialogHandle);
	if (result.id !== 'ok') return;

	const approved = extractSelectedTags(
		result.formData as Record<string, Record<string, string>> | undefined,
		classified,
	);
	if (!approved.length) return;

	let appliedCount = 0;
	for (const tag of approved) {
		let tagId = tag.existingId;
		if (!tagId) {
			const created = await joplin.data.post(['tags'], null, { title: tag.name });
			tagId = created.id;
		}
		await joplin.data.post(['tags', tagId, 'notes'], null, { id: note.id });
		appliedCount += 1;
	}

	await joplin.views.dialogs.showToast({
		message: `AI Smart Tagger: Added ${appliedCount} tag${appliedCount === 1 ? '' : 's'}.`,
		type: ToastType.Success,
	});
}

joplin.plugins.register({
	onStart: async function () {
		await joplin.settings.registerSection(SETTING_SECTION, {
			label: 'AI Smart Tagger',
			iconName: 'fas fa-tags',
		});

		await joplin.settings.registerSettings({
			[SETTING_MAX_TAGS]: {
				value: 5,
				type: SettingItemType.Int,
				minimum: 1,
				maximum: 10,
				section: SETTING_SECTION,
				public: true,
				label: 'Maximum tags to suggest',
				description: 'Number of new tag suggestions requested per note (1-10).',
			},
			[SETTING_USE_SEMANTIC]: {
				value: true,
				type: SettingItemType.Bool,
				section: SETTING_SECTION,
				public: true,
				label: 'Use similar notes to guide tag reuse',
				description: 'Uses local semantic search (joplin.ai.search) to include tags from related notes when available.',
			},
		});

		const dialogHandle = await joplin.views.dialogs.create('aiSmartTaggerDialog');
		await joplin.views.dialogs.setButtons(dialogHandle, [
			{ id: 'ok', title: 'Apply selected tags' },
			{ id: 'cancel', title: 'Cancel' },
		]);

		await joplin.commands.register({
			name: COMMAND_NAME,
			label: 'Suggest AI tags for current note',
			iconName: 'fas fa-tags',
			enabledCondition: 'oneNoteSelected',
			execute: async () => {
				await suggestAndApplyTags(dialogHandle);
			},
		});

		await joplin.views.toolbarButtons.create(
			'aiTaggerToolbarButton',
			COMMAND_NAME,
			ToolbarButtonLocation.NoteToolbar,
		);

		await joplin.views.menuItems.create(
			'aiTaggerToolsMenuItem',
			COMMAND_NAME,
			MenuItemLocation.Tools,
		);
	},
});
