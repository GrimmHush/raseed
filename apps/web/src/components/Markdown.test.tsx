import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown, safeHref } from './Markdown';

/** M17c Task 3: the Terms bodies are Markdown held in the database (C3), rendered without a dependency and without raw HTML. */
describe('Markdown (M17c Task 3)', () => {
  it('renders headings one level down (the page keeps the one h1), paragraphs joined across lines, and a rule', () => {
    const { container } = render(<Markdown source={'# Terms\n\nFirst line\nsame paragraph.\n\n## Fees\n\nSecond.\n\n---\n\nThird.'} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Terms' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Fees' })).toBeInTheDocument();
    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['First line same paragraph.', 'Second.', 'Third.']);
    expect(container.querySelectorAll('hr')).toHaveLength(1);
  });

  it('renders unordered and ordered lists, nested by indentation, with continuation lines joined to their item', () => {
    const { container } = render(
      <Markdown source={'- one\n  still one\n- two\n  - two a\n  - two b\n    - deep\n- three\n\n1. first\n2. second'} />,
    );
    const lists = container.querySelectorAll(':scope > div > ul, :scope > div > ol');
    expect([...lists].map((l) => l.tagName)).toEqual(['UL', 'OL']);
    const top = lists[0]!;
    const items = top.querySelectorAll(':scope > li');
    expect(items).toHaveLength(3);
    expect(items[0]!.textContent).toBe('one still one');
    const nested = items[1]!.querySelector(':scope > ul')!;
    expect([...nested.querySelectorAll(':scope > li')].map((li) => li.firstChild?.textContent)).toEqual(['two a', 'two b']);
    expect(nested.querySelector(':scope > li > ul > li')!.textContent).toBe('deep');
    expect([...lists[1]!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['first', 'second']);
  });

  it('renders bold, emphasis and code inline', () => {
    const { container } = render(<Markdown source={'A **bold [owner]** word, an *aside* and `terms_versions`.'} />);
    expect(container.querySelector('strong')!.textContent).toBe('bold [owner]');
    expect(container.querySelector('em')!.textContent).toBe('aside');
    expect(container.querySelector('code')!.textContent).toBe('terms_versions');
  });

  it('links only http(s), mailto and same-site paths; anything else stays plain text', () => {
    render(
      <Markdown
        source={'[site](https://raseedstock.com) [mail](mailto:info@raseedstock.com) [page](/terms) [bad](javascript:alert(1)) [data](data:text/html,x)'}
      />,
    );
    expect(screen.getByRole('link', { name: 'site' })).toHaveAttribute('href', 'https://raseedstock.com');
    expect(screen.getByRole('link', { name: 'site' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'mail' })).toHaveAttribute('href', 'mailto:info@raseedstock.com');
    expect(screen.getByRole('link', { name: 'page' })).toHaveAttribute('href', '/terms');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'data' })).toBeNull();
    expect(screen.getByText(/\[bad\]\(javascript:alert\(1\)\)/)).toBeInTheDocument();
  });

  it('shows a picture on a line of its own, from /guide/ only, at the size given (M30)', () => {
    const { container } = render(
      <Markdown source={'Before.\n![The receipt form](/guide/roles/en/receipt.png "360x640")\nAfter.'} />,
    );
    const img = screen.getByRole('img', { name: 'The receipt form' });
    expect(img).toHaveAttribute('src', '/guide/roles/en/receipt.png');
    expect(img).toHaveAttribute('width', '360');
    expect(img).toHaveAttribute('height', '640');
    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Before.', 'After.']);
  });

  it.each([
    ['another site', '![x](https://evil.example/a.png "10x10")'],
    ['a protocol-relative address', '![x](//evil.example/guide/a.png "10x10")'],
    ['a path outside /guide/', '![x](/api/files/a.png "10x10")'],
    ['a path that climbs out', '![x](/guide/../api/a.png "10x10")'],
    ['no size', '![x](/guide/a.png)'],
    ['no description', '![](/guide/a.png "10x10")'],
    ['a picture inside a sentence', 'See ![x](/guide/a.png "10x10") here.'],
  ])('never loads a picture given by %s', (_name, source) => {
    const { container } = render(<Markdown source={source} />);
    expect(container.querySelector('img')).toBeNull();
  });

  it('never renders HTML from the source: tags and entities are text', () => {
    const { container } = render(<Markdown source={'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)> &amp; **<b>x</b>**'} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img src=x onerror=alert(1)> &amp; <b>x</b>');
  });

  it('renders a pipe table with its header row', () => {
    render(<Markdown source={'| Who | Where |\n|---|---|\n| Railway | Amsterdam |\n| Resend | eu-west-1 |'} />);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Who', 'Where']);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('cell', { name: 'eu-west-1' })).toBeInTheDocument();
  });

  it('renders a blockquote, and Windows line endings read as plain ones', () => {
    const { container } = render(<Markdown source={'> quoted\r\n> on.\r\n\r\nAfter.'} />);
    expect(container.querySelector('blockquote')!.textContent).toBe('quoted on.');
    expect(container.querySelector(':scope > div > p')!.textContent).toBe('After.');
  });

  it('keeps an ordered list whole across blank lines, and starts it at its first number', () => {
    const { container } = render(<Markdown source={'1. first\n\n2. second\n\n   more of second\n\nAfter.\n\n3. third\n4. fourth'} />);
    const lists = container.querySelectorAll('ol');
    expect(lists).toHaveLength(2);
    expect([...lists[0]!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['first', 'second more of second']);
    expect(lists[0]).not.toHaveAttribute('start');
    expect(lists[1]).toHaveAttribute('start', '3');
    expect(container.querySelector(':scope > div > p')!.textContent).toBe('After.');
  });

  it('a wrapped line that begins with a number is part of its paragraph, not a list', () => {
    const { container } = render(<Markdown source={'The rule was adopted in\n2026. It applies to every plan.'} />);
    expect(container.querySelector('ol')).toBeNull();
    expect(container.querySelector('p')!.textContent).toBe('The rule was adopted in 2026. It applies to every plan.');
  });
});

/** Fix round 1 (M1): a same-site path must stay on this site. */
describe('safeHref (M1)', () => {
  it.each(['/terms', '/terms/2027-01-01', '/settings/billing#x', 'https://raseedstock.com/a', 'mailto:info@raseedstock.com'])('allows %s', (href) => {
    expect(safeHref(href)).toBe(href);
  });

  it.each([
    ['a protocol-relative URL', '//evil.example'],
    ['a backslash after the slash (browsers read it as //)', '/\\evil.example'],
    ['two backslashes', '\\\\evil.example'],
    ['a tab inside', '/te\trms'],
    ['a newline inside', 'https://raseedstock.com/\nx'],
    ['a NUL inside', '/terms\u0000'],
    ['a DEL inside', 'mailto:a@b.c\u007f'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,x'],
    ['a relative path', 'terms'],
  ])('refuses %s', (_name, href) => {
    expect(safeHref(href)).toBeNull();
  });

  it('D-199: a heading may carry an anchor, which becomes its id and is not shown; a link may point at it', () => {
    render(<Markdown source={'# Part B: Privacy Policy {#privacy}\n\n## Plain {#Not-Valid}\n\nSee [the policy](#privacy) and [bad](#a b).'} />);
    const heading = screen.getByRole('heading', { level: 2, name: 'Part B: Privacy Policy' });
    expect(heading).toHaveAttribute('id', 'privacy');
    expect(screen.getByRole('heading', { level: 3, name: 'Plain {#Not-Valid}' })).not.toHaveAttribute('id');
    const link = screen.getByRole('link', { name: 'the policy' });
    expect(link).toHaveAttribute('href', '#privacy');
    expect(link).not.toHaveAttribute('target');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
  });

  it('a refused link stays literal text', () => {
    render(<Markdown source={'[home](/\\evil.example)'} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
