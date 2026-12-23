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
  sort = '';
  descending = false;
  filtersOpen = false;
  expanded = new Set<string>();
  status = '';
  get mode() {
    return this.ids.size === 1 ? 'single' : this.method;
  }

  render(items: Candidate[], synced: Candidate[], update: () => void) {
    const groups = new Map<string, Candidate[]>();
    for (const item of [...items, ...synced]) {
      if (this.language && item.languageLabel !== this.language) continue;
      const group = groups.get(item.rawSlug) ?? [];
      group.push(item);
      groups.set(item.rawSlug, group);
    }
    const eligible = new Set(items.map((i) => i.submissionId));
    for (const id of this.ids) if (!eligible.has(id)) this.ids.delete(id);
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
          (!this.difficulty || (row.difficulty ?? 'Unknown') === this.difficulty)
      )
      .sort((a, b) => {
        const compare =
          this.sort === 'Problem'
            ? a.title.localeCompare(b.title)
            : this.sort === 'Difficulty'
              ? ['easy', 'medium', 'hard', 'Unknown'].indexOf(a.difficulty ?? 'Unknown') -
                ['easy', 'medium', 'hard', 'Unknown'].indexOf(b.difficulty ?? 'Unknown')
              : this.sort === 'Language'
                ? a.languageLabel.localeCompare(b.languageLabel)
                : this.sort === 'Status'
                  ? Number(!a.active.length) - Number(!b.active.length)
                  : Number(!a.active.length) - Number(!b.active.length) || b.date - a.date;
        return this.descending ? -compare : compare;
      });
    const heading = (text: string) =>
      el(
        'th',
        {
          attrs: {
            'aria-sort':
              this.sort === text ? (this.descending ? 'descending' : 'ascending') : 'none',
          },
        },
        el('button', {
          type: 'button',
          id: 'import-sort-' + text,
          text: text + (this.sort === text ? (this.descending ? ' ↓' : ' ↑') : ''),
          onClick: () => {
            this.descending = this.sort === text && !this.descending;
            this.sort = text;
            this.page = 0;
            update();
          },
        })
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
          id: 'import-' + label.replaceAll(' ', '-'),
          className: 'hs-select',
          attrs: { 'aria-label': label },
          onChange: (e) => {
            choose((e.target as HTMLSelectElement).value);
            if (label !== 'Commit method') {
              this.page = 0;
              this.filtersOpen = false;
            }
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
      { className: 'hs-stack hs-import-selection' },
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
        el(
          'details',
          { className: 'hs-import-menu', attrs: this.filtersOpen ? { open: '' } : {} },
          el('summary', {
            id: 'import-filters',
            text:
              'Filters' +
              ([this.language, this.difficulty, this.status].filter(Boolean).length ? ' •' : ''),
            onClick: () => {
              this.filtersOpen = !this.filtersOpen;
            },
          }),
          el(
            'div',
            { className: 'hs-stack' },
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
            createButton({
              label: 'Reset filters',
              onClick: () => {
                this.language = this.difficulty = this.status = '';
                this.page = 0;
                this.filtersOpen = false;
                update();
              },
            })
          )
        )
      ),
      el(
        'div',
        { className: 'hs-import-toolbar hs-row' },
        items.length ? el('strong', { text: picked + ' selected', role: 'status' }) : null,
        picked
          ? createButton({
              label: 'Clear',
              onClick: () => {
                this.ids.clear();
                update();
              },
            })
          : null,
        el('span', {
          text: (count ? start + 1 : 0) + '–' + (start + visible.length) + ' of ' + count,
        }),
        count > 25
          ? createButton({
              label: '‹',
              ariaLabel: 'Previous page',
              disabled: !start,
              onClick: () => {
                this.page--;
                update();
              },
            })
          : null,
        count > 25
          ? createButton({
              label: '›',
              ariaLabel: 'Next page',
              disabled: start + 25 >= count,
              onClick: () => {
                this.page++;
                update();
              },
            })
          : null
      ),
      (allPage || !current.length) && matching.some((i) => !this.ids.has(i.submissionId))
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
                current.length
                  ? checkbox(current, 'Select eligible problems on this page', 'import-page-check')
                  : null
              ),
              ...['Problem', 'Difficulty', 'Language', 'Status'].map(heading)
            )
          ),
          el(
            'tbody',
            {},
            ...visible.map((row) =>
              el(
                'tr',
                {},
                el(
                  'td',
                  {},
                  row.active.length
                    ? checkbox(row.active, row.title, 'import-row-' + row.submissionId)
                    : null
                ),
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
                        { attrs: this.expanded.has(row.rawSlug) ? { open: '' } : {} },
                        el('summary', {
                          text: row.group.length + ' languages',
                          onClick: () => {
                            if (this.expanded.has(row.rawSlug)) this.expanded.delete(row.rawSlug);
                            else this.expanded.add(row.rawSlug);
                          },
                        }),
                        ...row.group.map((i) =>
                          el(
                            'label',
                            {},
                            eligible.has(i.submissionId)
                              ? checkbox(
                                  [i],
                                  row.title + ' ' + i.languageLabel,
                                  'import-lang-' + i.submissionId
                                )
                              : null,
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
      picked ? method : null,
      picked && this.mode !== 'sequential'
        ? el(
            'details',
            { attrs: this.custom ? { open: '' } : {} },
            el('summary', { text: 'Advanced · commit message' }),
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
