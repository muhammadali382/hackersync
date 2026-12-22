import { el } from '../components/dom.ts';
import { createButton } from '../components/primitives.ts';

export interface Candidate {
  submissionId: number;
  rawSlug: string;
  title: string;
  languageLabel: string;
  submittedAtMs: number;
  difficulty?: string | undefined;
}
export const methods = {
  single: 'Single · one commit per problem',
  bulk: 'Bulk · up to 10 problems per commit',
  sequential: 'Sequential · one commit per problem',
};
export type Method = keyof typeof methods;
export class Selection {
  ids = new Set<number>();
  method: Method = 'sequential';
  custom = '';
  page = 0;
  query = '';
  language = '';
  difficulty = '';
  sort = 'Newest';
  status = '';
  get mode() {
    return this.ids.size === 1 ? 'single' : this.method;
  }

  render(items: Candidate[], synced: Candidate[], update: () => void) {
    const groups = new Map<string, Candidate[]>();
    for (const item of [...items, ...synced]) {
      const group = groups.get(item.rawSlug) ?? [];
      group.push(item);
      groups.set(item.rawSlug, group);
    }
    const eligible = new Set(items.map((i) => i.submissionId));
    const rows = [...groups.values()]
      .map((group) => ({
        ...group[0]!,
        group,
        active: group.filter((i) => eligible.has(i.submissionId)),
        date: Math.max(...group.map((i) => i.submittedAtMs)),
      }))
      .filter(
        (row) =>
          (!this.status || this.status === (row.active.length ? 'Ready' : 'Synced')) &&
          row.title.toLowerCase().includes(this.query.trim().toLowerCase()) &&
          (!this.language || row.group.some((i) => i.languageLabel === this.language)) &&
          (!this.difficulty || (row.difficulty ?? 'Unknown') === this.difficulty)
      )
      .sort((a, b) =>
        this.sort === 'Title'
          ? a.title.localeCompare(b.title)
          : this.sort === 'Oldest'
            ? a.date - b.date
            : b.date - a.date
      );
    const start = this.page * 25;
    const visible = rows.slice(start, start + 25);
    const current = visible.flatMap((r) => r.active);
    const matching = rows.flatMap((r) => r.active);
    const change = (list: Candidate[], checked: boolean) => {
      for (const i of list)
        if (checked) this.ids.add(i.submissionId);
        else this.ids.delete(i.submissionId);
      update();
    };
    const checkbox = (list: Candidate[], label: string, id: string) => {
      const count = list.filter((i) => this.ids.has(i.submissionId)).length;
      const box = el('input', {
        type: 'checkbox',
        id,
        attrs: { 'aria-label': label },
        checked: !!count && count === list.length,
        disabled: !list.length,
        onChange: (e) => change(list, (e.target as HTMLInputElement).checked),
      });
      box.indeterminate = count > 0 && count < list.length;
      return box;
    };
    const select = (
      label: string,
      choices: string[],
      value: string,
      choose: (v: string) => void
    ) => {
      const input = el(
        'select',
        {
          className: 'hs-select',
          attrs: { 'aria-label': label },
          onChange: (e) => {
            choose((e.target as HTMLSelectElement).value);
            this.page = 0;
            update();
          },
        },
        ...choices.map((v) => el('option', { text: v || label, value: v }))
      );
      input.value = value;
      return input;
    };
    const allPage = current.length > 0 && current.every((i) => this.ids.has(i.submissionId));
    const count = rows.length;
    const picked = new Set(items.filter((i) => this.ids.has(i.submissionId)).map((i) => i.rawSlug))
      .size;
    const method = select('Commit method', Object.keys(methods), this.mode, (v) => {
      this.method = v as Method;
      this.custom = '';
    });
    method.id = 'import-method';
    method.disabled = this.ids.size <= 1;
    for (const opt of Array.from(method.options ?? []))
      opt.textContent = methods[opt.value as Method];
    return el(
      'div',
      { className: 'hs-stack' },
      el(
        'div',
        { className: 'hs-import-filters' },
        el('input', {
          id: 'import-search',
          className: 'hs-input',
          type: 'search',
          value: this.query,
          placeholder: 'Search problems',
          attrs: { 'aria-label': 'Search problems' },
          onInput: (e) => {
            this.query = (e.target as HTMLInputElement).value;
            this.page = 0;
            update();
          },
        }),
        select(
          'All languages',
          ['', ...new Set([...items, ...synced].map((i) => i.languageLabel))],
          this.language,
          (v) => (this.language = v)
        ),
        select(
          'All difficulties',
          ['', 'easy', 'medium', 'hard', 'Unknown'],
          this.difficulty,
          (v) => (this.difficulty = v)
        ),
        select('All statuses', ['', 'Ready', 'Synced'], this.status, (v) => (this.status = v)),
        select('Sort by', ['Newest', 'Oldest', 'Title'], this.sort, (v) => (this.sort = v))
      ),
      el(
        'div',
        { className: 'hs-import-toolbar hs-row' },
        el('strong', { text: picked + ' selected', role: 'status' }),
        createButton({
          label: 'Clear',
          disabled: !picked,
          onClick: () => {
            this.ids.clear();
            update();
          },
        }),
        el('span', {
          text: (count ? start + 1 : 0) + '–' + (start + visible.length) + ' of ' + count,
        }),
        createButton({
          label: '‹',
          ariaLabel: 'Previous page',
          disabled: !start,
          onClick: () => {
            this.page--;
            update();
          },
        }),
        createButton({
          label: '›',
          ariaLabel: 'Next page',
          disabled: start + 25 >= count,
          onClick: () => {
            this.page++;
            update();
          },
        })
      ),
      allPage && matching.some((i) => !this.ids.has(i.submissionId))
        ? createButton({
            id: 'import-select-all',
            label:
              'Select all ' + rows.filter((r) => r.active.length).length + ' matching problems',
            onClick: () => change(matching, true),
          })
        : null,
      el(
        'div',
        { className: 'hs-import-scroll' },
        el(
          'table',
          { className: 'hs-import-table' },
          el(
            'thead',
            {},
            el(
              'tr',
              {},
              el(
                'th',
                {},
                checkbox(current, 'Select eligible problems on this page', 'import-page-check')
              ),
              ...['Problem', 'Difficulty', 'Language', 'Status'].map((text) => el('th', { text }))
            )
          ),
          el(
            'tbody',
            {},
            ...visible.map((row) =>
              el(
                'tr',
                {},
                el('td', {}, checkbox(row.active, row.title, 'import-row-' + row.submissionId)),
                el(
                  'td',
                  {},
                  el('a', {
                    text: row.title,
                    href:
                      'https://www.hackerrank.com/challenges/' +
                      encodeURIComponent(row.rawSlug) +
                      '/problem',
                    target: '_blank',
                    rel: 'noopener noreferrer',
                  }),
                  el('small', { text: new Date(row.date).toLocaleDateString() })
                ),
                el('td', {
                  className: 'hs-level-' + (row.difficulty ?? 'unknown'),
                  text: row.difficulty ?? '—',
                }),
                el(
                  'td',
                  {},
                  row.group.length === 1
                    ? row.languageLabel
                    : el(
                        'details',
                        {},
                        el('summary', { text: row.group.length + ' languages' }),
                        ...row.group.map((i) =>
                          el(
                            'label',
                            {},
                            checkbox(
                              eligible.has(i.submissionId) ? [i] : [],
                              row.title + ' ' + i.languageLabel,
                              'import-lang-' + i.submissionId
                            ),
                            i.languageLabel + (eligible.has(i.submissionId) ? '' : ' · Synced')
                          )
                        )
                      )
                ),
                el('td', { text: row.active.length ? 'Ready' : 'Synced' })
              )
            )
          )
        )
      ),
      !count ? el('p', { text: 'No problems match these filters.' }) : null,
      el('label', { htmlFor: 'import-method', text: 'Commit method' }),
      method,
      el('p', {
        className: 'hs-muted',
        text:
          this.mode === 'bulk'
            ? 'All selected problems will be processed in groups of up to 10.'
            : 'Each selected problem gets its own commit using your automatic sync template.',
      }),
      this.mode !== 'sequential'
        ? el(
            'details',
            { attrs: this.custom ? { open: '' } : {} },
            el('summary', { text: 'Customize commit message' }),
            el('input', {
              className: 'hs-input',
              attrs: { maxlength: '72', 'aria-label': 'Custom commit summary' },
              value: this.custom,
              placeholder: 'Leave blank for automatic messages',
              onInput: (e) => (this.custom = (e.target as HTMLInputElement).value),
            }),
            el('small', {
              text: 'Use a short action and description, e.g. “Add array solutions”. Applies to each commit in this import.',
            })
          )
        : null
    );
  }
}
