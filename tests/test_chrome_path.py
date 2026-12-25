"""chrome_path() finds a browser without a hard-coded Linux path (no browser is started here).
Run: python3 -I tests/test_chrome_path.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chrome import chrome_path

fail = 0
def check(name, cond):
    global fail
    if not cond:
        fail += 1; print('FAIL', name)

HERE = os.path.abspath(__file__)
# 1. CHROME_PATH wins when it points at a real file
check('CHROME_PATH used when it exists', chrome_path(env={'CHROME_PATH': HERE}, system=[]) == HERE)
# 2. a CHROME_PATH that does not exist is ignored, not trusted
check('missing CHROME_PATH ignored', chrome_path(env={'CHROME_PATH': '/no/such/chrome'}, system=[]) is None)
# 3. a system Chrome is used when it exists (the CI runner case)
check('system chrome used when present', chrome_path(env={}, system=[HERE]) == HERE)
# 4. nothing found: None, so Playwright uses its own cached Chromium (the Mac case)
check('None when nothing is found', chrome_path(env={}, system=['/usr/bin/google-chrome-does-not-exist']) is None)
# 5. the default system list names /usr/bin/google-chrome first, so CI keeps its old behavior
import chrome
check('default list starts with /usr/bin/google-chrome', chrome.SYSTEM_CHROME[0] == '/usr/bin/google-chrome')
print('FAILED' if fail else 'ok')
sys.exit(1 if fail else 0)
