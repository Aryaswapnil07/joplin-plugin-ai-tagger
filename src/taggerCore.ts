export interface TagInfo {
	id: string;
	title: string;
}

export interface ClassifiedTag {
	name: string;
	isExisting: boolean;
	existingId?: string;
}

export interface PromptMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

const MAX_BODY_CHARS = 4000;
const MAX_EXISTING_TAGS_IN_PROMPT = 100;
const MAX_TAG_LENGTH = 50;

export function normalizeTag(raw: string): string {
	return raw
		.trim()
		.replace(/^#+/, '')
		.replace(/^["'`]+|["'`]+$/g, '')
		.replace(/\s+/g, ' ')
		.toLowerCase();
}

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

export function buildTagSuggestionMessages(
	noteTitle: string,
	noteBody: string,
	existingTags: string[],
	relatedTags: string[],
	maxTags: number,
): PromptMessage[] {
	const safeMax = Math.max(1, Math.min(10, Math.floor(maxTags)));
	const truncatedBody = noteBody.length > MAX_BODY_CHARS
		? `${noteBody.slice(0, MAX_BODY_CHARS)}\n...(truncated)`
		: noteBody;

	const vaultTagList = existingTags.slice(0, MAX_EXISTING_TAGS_IN_PROMPT).join(', ') || '(none)';
	const neighborTagList = relatedTags.slice(0, 20).join(', ') || '(none)';

	return [
		{
			role: 'system',
			content: [
				`You suggest concise topic tags for personal notes (at most ${safeMax} tags).`,
				'Prefer reusing existing tags from the user\'s vault when they fit.',
				'Use lowercase, short phrases (1-3 words), and no # prefix.',
				'Respond ONLY with a JSON array of strings, for example: ["typescript", "notes"].',
			].join(' '),
		},
		{
			role: 'user',
			content: [
				`Title: ${noteTitle || '(untitled)'}`,
				`Existing vault tags: ${vaultTagList}`,
				`Tags used on semantically similar notes: ${neighborTagList}`,
				'Note content:',
				truncatedBody || '(empty)',
			].join('\n'),
		},
	];
}

function tryExtractCandidates(rawResponse: string): string[] {
	const trimmed = rawResponse.trim();
	if (!trimmed) return [];

	const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const jsonCandidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

	try {
		const parsed = JSON.parse(jsonCandidate);
		if (Array.isArray(parsed)) {
			return parsed.filter((item): item is string => typeof item === 'string');
		}
		if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { tags?: unknown }).tags)) {
			return ((parsed as { tags: unknown[] }).tags).filter((item): item is string => typeof item === 'string');
		}
	} catch {
		// Fall back to line/comma parsing below when the model ignores JSON formatting.
	}

	const arrayMatch = jsonCandidate.match(/\[[\s\S]*\]/);
	if (arrayMatch) {
		try {
			const parsed = JSON.parse(arrayMatch[0]);
			if (Array.isArray(parsed)) {
				return parsed.filter((item): item is string => typeof item === 'string');
			}
		} catch {
			// Ignore and use plain-text fallback.
		}
	}

	return trimmed
		.split(/[\n,]/)
		.map((part) => part.replace(/^[-*\d.)\s]+/, '').trim())
		.filter(Boolean);
}

export function parseTagSuggestions(
	rawResponse: string,
	maxTags: number,
	alreadyAttached: string[],
): string[] {
	const limit = Math.max(1, Math.min(10, Math.floor(maxTags)));
	const attachedSet = new Set(alreadyAttached.map(normalizeTag).filter(Boolean));
	const seen = new Set<string>();
	const result: string[] = [];

	for (const candidate of tryExtractCandidates(rawResponse)) {
		const normalized = normalizeTag(candidate);
		if (!normalized || normalized.length > MAX_TAG_LENGTH) continue;
		if (attachedSet.has(normalized) || seen.has(normalized)) continue;
		seen.add(normalized);
		result.push(normalized);
		if (result.length >= limit) break;
	}

	return result;
}

export function classifySuggestions(
	suggestions: string[],
	existingTags: TagInfo[],
): ClassifiedTag[] {
	const byNormalizedTitle = new Map<string, TagInfo>();
	for (const tag of existingTags) {
		const key = normalizeTag(tag.title);
		if (key && !byNormalizedTitle.has(key)) {
			byNormalizedTitle.set(key, tag);
		}
	}

	return suggestions.map((name) => {
		const match = byNormalizedTitle.get(normalizeTag(name));
		if (match) {
			return { name: match.title, isExisting: true, existingId: match.id };
		}
		return { name, isExisting: false };
	});
}

export function renderReviewDialogHtml(noteTitle: string, items: ClassifiedTag[]): string {
	const rows = items.map((item, idx) => {
		const badge = item.isExisting
			? '<span style="color:#1b7a3d;font-size:11px;margin-left:6px;">(existing)</span>'
			: '<span style="color:#2563eb;font-size:11px;margin-left:6px;">(new)</span>';
		return `
			<label style="display:flex;align-items:center;gap:8px;padding:6px 0;cursor:pointer;">
				<input type="checkbox" name="tag_${idx}" value="1" checked />
				<span>${escapeHtml(item.name)}${badge}</span>
			</label>`;
	}).join('\n');

	return `
		<div style="font-family:sans-serif;padding:4px 8px;min-width:280px;">
			<h3 style="margin:0 0 8px 0;">Suggested tags</h3>
			<p style="margin:0 0 10px 0;font-size:12px;opacity:0.8;">
				Note: <strong>${escapeHtml(noteTitle || '(untitled)')}</strong>
			</p>
			<form name="aiTagsForm">
				${rows}
			</form>
		</div>`;
}

export function extractSelectedTags(
	formData: Record<string, Record<string, string>> | undefined,
	items: ClassifiedTag[],
): ClassifiedTag[] {
	const form = formData?.aiTagsForm;
	if (!form) return [];
	return items.filter((_, idx) => Boolean(form[`tag_${idx}`]));
}
