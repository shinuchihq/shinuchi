#!/usr/bin/env bash
# The Import from Substack workflow's work (Tooling and release tab). It ships with the CLI, so the
# workflow a writer adds from Get started stays short enough for a link to fill in, and a fix here
# reaches the site with its next update. It finds Substack's posts ZIP in a draft release, turns the
# posts into Markdown with their images, opens a pull request, and deletes the draft release. It
# never commits a CSV.
#
# From the workflow: GH_TOKEN, RELEASE_TAG (reaches the shell only as a variable) and REPO_PRIVATE.
# Anything but REPO_PRIVATE=true is taken as public.
set -euo pipefail

# Only a draft release is used, found by its ID, so a published release is never downloaded
# or deleted. Draft listings need push access, which this job has; the release-by-tag
# endpoint returns published releases only (docs.github.com/en/rest/releases/releases).
release=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases" \
  --jq '.[] | select(.draft and .tag_name == env.RELEASE_TAG) | .id' | head -n 1)
if [ -z "$release" ]; then
  echo "::error::No draft release has the tag $RELEASE_TAG. Make a draft release, attach Substack's posts ZIP, and run this again with its tag."
  exit 1
fi
asset=$(gh api "repos/$GITHUB_REPOSITORY/releases/$release" \
  --jq '[.assets[] | select(.name | ascii_downcase | endswith(".zip"))][0].id // empty')
if [ -z "$asset" ]; then
  echo "::error::The draft release $RELEASE_TAG has no ZIP attached."
  exit 1
fi
mkdir -p "$RUNNER_TEMP/substack"
gh api -H 'Accept: application/octet-stream' "repos/$GITHUB_REPOSITORY/releases/assets/$asset" \
  > "$RUNNER_TEMP/substack/export.zip"

# In a public repository every pushed file can be read by anyone, before the pull request is
# merged or closed, so posts for paid subscribers are taken out of the export first: their
# rows in posts.csv (audience only_paid or founding, as the importer reads it) and their HTML.
# A private repository imports them as drafts.
left=0
if [ "${REPO_PRIVATE:-false}" != true ]; then
  left=$(python3 - "$RUNNER_TEMP/substack/export.zip" "$RUNNER_TEMP/substack/public.zip" <<'PY'
import csv, io, sys, zipfile
PAID = {'only_paid', 'founding'}
with zipfile.ZipFile(sys.argv[1]) as z:
    names = [n for n in z.namelist() if n == 'posts.csv' or n.endswith('/posts.csv')]
    name = min(names, key=len) if names else None
    rows, fields = [], []
    if name is not None:
        reader = csv.DictReader(io.StringIO(z.read(name).decode('utf-8-sig'), newline=''))
        rows, fields = list(reader), reader.fieldnames or []
    paid = [r for r in rows if (r.get('audience') or '').strip() in PAID]
    prefix = name[: -len('posts.csv')] if name else ''
    drop = {f"{prefix}posts/{r.get('post_id') or ''}.html" for r in paid}
    with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as out:
        for info in z.infolist():
            if info.filename in drop:
                continue
            if info.filename == name:
                text = io.StringIO()
                writer = csv.DictWriter(text, fieldnames=fields, lineterminator='\r\n')
                writer.writeheader()
                writer.writerows(r for r in rows if r not in paid)
                out.writestr(info, text.getvalue())
            else:
                out.writestr(info, z.read(info))
print(len(paid))
PY
)
  mv "$RUNNER_TEMP/substack/public.zip" "$RUNNER_TEMP/substack/export.zip"
fi

# Turn the posts into Markdown, with their images.
pnpm exec shinuchi import substack "$RUNNER_TEMP/substack/export.zip" | tee "$RUNNER_TEMP/report.md"
if [ "$left" -gt 0 ]; then
  posts="${left} posts for paid subscribers were"
  [ "$left" = 1 ] && posts='1 post for paid subscribers was'
  printf '\n%s\n' "${posts} left out, because this repository is public and anyone can read what it holds. To bring them over as drafts, make the repository private (Settings → General → Change visibility), then run this import again with a new draft release; posts already imported stay as they are." >> "$RUNNER_TEMP/report.md"
fi
cat "$RUNNER_TEMP/report.md" >> "$GITHUB_STEP_SUMMARY"

# Commit on a new branch and open the pull request.
branch="import/substack-$(date -u +%Y-%m-%d-%H%M)"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git switch -c "$branch"
git add -- src/content/posts src/settings/redirects.json
git commit -s -m 'feat(content): import posts from Substack'
git push origin "$branch"
if ! gh pr create --head "$branch" --title 'Import posts from Substack' --body-file "$RUNNER_TEMP/report.md"; then
  {
    echo
    echo "GitHub didn't let this workflow open the pull request, so open it yourself: https://github.com/$GITHUB_REPOSITORY/compare/$branch?expand=1"
    echo
    echo 'To let the next run open it for you, turn on Settings → Actions → General → Allow GitHub Actions to create and approve pull requests.'
  } >> "$GITHUB_STEP_SUMMARY"
fi

# The same release, by ID, and only while it is still a draft. Tags are left alone: one that
# existed before may belong to something else.
if [ "$(gh api "repos/$GITHUB_REPOSITORY/releases/$release" --jq '.draft')" != true ]; then
  echo "::warning::The release $RELEASE_TAG is no longer a draft, so it was left in place. Delete it yourself if it still holds the export."
  exit 0
fi
gh api -X DELETE "repos/$GITHUB_REPOSITORY/releases/$release"
