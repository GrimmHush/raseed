import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HideableIssueField } from '@raseed/shared';
import { initI18n, setLocale } from '../../i18n';
import { IssueFields, NO_TAGS } from './IssueFields';

const lists = { BLOCK: [], FLOOR: [], ELEMENT: [] };

function show(hidden?: HideableIssueField[]) {
  render(<IssueFields lists={lists} tags={NO_TAGS} onChange={() => undefined} refused={{}} hiddenIssueFields={hidden} />);
}

describe('IssueFields', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('offers supervisor as a free text field of at most 200 characters', () => {
    show();
    const supervisor = screen.getByLabelText('Supervisor');
    expect(supervisor).toHaveAttribute('maxlength', '200');
    expect(['Block', 'Floor', 'Apartment', 'Element'].every((name) => screen.queryByLabelText(name))).toBe(true);
  });

  it('drops every field the company hides', () => {
    show(['supervisor', 'element']);
    expect(screen.getAllByRole('textbox').map((box) => box.id)).toEqual(['movement-block', 'movement-floor', 'movement-apartment']);
    expect(screen.queryByLabelText('Supervisor')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Element')).not.toBeInTheDocument();
  });
});
