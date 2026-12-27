// Guards: the branch name as a link (not connected yet).
import { describe, expect, it } from 'bun:test';
import { encodeGitRefForUrlPath } from '../../src/utils/hyperlink';

describe('branch name in a URL', () => {
  it('keeps the slashes between parts and encodes what would cut the URL short', () => {
    expect(encodeGitRefForUrlPath('feature/issue#1')).toBe('feature/issue%231');
    expect(encodeGitRefForUrlPath('fix/a?b%c d')).toBe('fix/a%3Fb%25c%20d');
  });

  it('leaves an ordinary branch name alone', () => {
    expect(encodeGitRefForUrlPath('chore/remove-redundant')).toBe('chore/remove-redundant');
  });
});
