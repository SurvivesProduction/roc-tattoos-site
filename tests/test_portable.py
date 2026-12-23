"""The browser tests must not write outside the repo's sibling shots folder or hard-wire one machine's paths.
Run: python3 -I tests/test_portable.py  (stdlib only)"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bad = []
for t in ('gallery.py', 'hours.py', 'smoke.py', 'test_csp_browser.py', 'test_mobile.py'):
    src = open(os.path.join(ROOT, 'tests', t), encoding='utf-8').read()
    if '/home/claude/pdf' in src:
        bad.append(f'{t}: hard-wired /home/claude/pdf output dir')
    if "executable_path='/usr/bin/google-chrome'" in src:
        bad.append(f'{t}: Chrome path not overridable (use ROC_CHROME)')
for b in bad:
    print('FAIL', b)
print(f'{5 * 2 - len(bad)}/10 portability checks passed' if not bad else f'{len(bad)} portability problems')
sys.exit(1 if bad else 0)
