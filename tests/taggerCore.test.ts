import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildTagSuggestionMessages,
	classifySuggestions,
	escapeHtml,
	extractSelectedTags,
	normalizeTag,
	parseTagSuggestions,
	renderReviewDialogHtml,
} from '../src/taggerCore.ts';

describe('normalizeTag', () => {
	it('trims, lowercases, strips hashes and quotes, and collapses whitespace', () => {
		assert.equal(normalizeTag('  #TypeScript  '), 'typescript');
		assert.equal(normalizeTag('"Machine   Learning"'), 'machine learning');
		assert.equal(normalizeTag('###'), '');
	});
});

describe('buildTagSuggestionMessages', () => {
	it('includes vault tags, neighbor tags, and truncates long bodies', () => {
		const longBody = 'a'.repeat(5000);
		const messages = buildTagSuggestionMessages(
			'My Note',
			longBody,
			['typescript', 'gsoc'],
			['react'],
			5,
		);
		assert.equal(messages.length, 2);
		assert.match(messages[0].content, /at most 5 tags/);
		assert.match(messages[1].content, /Existing vault tags: typescript, gsoc/);
		assert.match(messages[1].content, /similar notes: react/);
		assert.match(messages[1].content, /\(truncated\)/);
	});
});

describe('parseTagSuggestions', () => {
	it('parses plain JSON arrays, deduplicates, filters attached tags, and caps results', () => {
		const result = parseTagSuggestions(
			'["TypeScript", "#react", "typescript", "already", "node", "testing"]',
			3,
			['Already'],
		);
		assert.deepEqual(result, ['typescript', 'react', 'node']);
	});

	it('parses markdown-fenced JSON arrays and wrapper objects', () => {
		assert.deepEqual(
			parseTagSuggestions('```json\n["alpha", "beta"]\n```', 5, []),
			['alpha', 'beta'],
		);
		assert.deepEqual(
			parseTagSuggestions('{"tags": ["security", "e2ee"]}', 5, []),
			['security', 'e2ee'],
		);
	});

	it('falls back cleanly to bullet or comma-separated lists', () => {
		assert.deepEqual(
			parseTagSuggestions('- javascript\n- notes\n- gsoc', 5, []),
			['javascript', 'notes', 'gsoc'],
		);
		assert.deepEqual(parseTagSuggestions('', 5, []), []);
	});
});

describe('classifySuggestions & review dialog', () => {
	it('marks existing vault tags vs new tags case-insensitively', () => {
		const classified = classifySuggestions(
			['typescript', 'new topic'],
			[{ id: 'tag-1', title: 'TypeScript' }],
		);
		assert.deepEqual(classified, [
			{ name: 'TypeScript', isExisting: true, existingId: 'tag-1' },
			{ name: 'new topic', isExisting: false },
		]);
	});

	it('escapes HTML in rendered dialog and extracts only checked tags', () => {
		const items = [
			{ name: '<script>x</script>', isExisting: false },
			{ name: 'TypeScript', isExisting: true, existingId: 'tag-1' },
		];
		const html = renderReviewDialogHtml('A & B', items);
		assert.ok(html.includes('A &amp; B'));
		assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
		assert.ok(!html.includes('<script>'));

		const selected = extractSelectedTags({ aiTagsForm: { tag_1: '1' } }, items);
		assert.deepEqual(selected, [{ name: 'TypeScript', isExisting: true, existingId: 'tag-1' }]);
	});

	it('escapeHtml encodes all special characters', () => {
		assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
	});
});
