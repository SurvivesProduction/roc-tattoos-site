"""Find the browser for the Playwright tests.
Order: $CHROME_PATH if that file exists, then a system Chrome (CI keeps /usr/bin/google-chrome), else None,
and None makes Playwright use its own cached Chromium (~/Library/Caches/ms-playwright on a Mac)."""
import os

SYSTEM_CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']


def chrome_path(env=None, system=None):
    env = os.environ if env is None else env
    p = env.get('CHROME_PATH')
    if p and os.path.isfile(p):
        return p
    for c in (SYSTEM_CHROME if system is None else system):
        if os.path.isfile(c):
            return c
    return None
