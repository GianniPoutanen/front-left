# Working on Front Left

Simple ticketing for small events. `README.md` says what it does and how to run it.

- `npm test` runs every test. It has to pass before you hand over a change.
- There is nothing to install. Ask before adding a package.
- This repository is public. So are its issues, pull requests and project memory.
- Merging to `main` puts the online demo live.

## Project memory

`docs/memory/` is what this project has learned. Everyone who works on it shares it, people and agents.

**Before you plan a change**, read `docs/memory/INDEX.md`, and open the entries that touch what you are changing. Follow the decisions. If one is in the way, say so and ask. Don't quietly work around it. If an entry and the code disagree, trust the code and fix the entry.

**Before you hand over a change**, ask whether you learned something the next person would get wrong without being told. Usually the answer is no, and then you add nothing. If it is yes, put it in the same pull request as the change:

- `docs/memory/decisions/`: a choice with a reason, that someone could reasonably undo by mistake
- `docs/memory/lessons/`: something that went wrong or nearly did, and how to avoid it
- `docs/memory/architecture.md`: how things fit together now. Change it when that changes

Don't record what the code already makes plain, what a task did, or plans. Git has the history, and GitHub issues have the work still to do. Never put in secrets, anyone's personal details, or an unfixed security problem.

An entry is one fact in a short file:

```
---
summary: One line for the index that says when this matters
files: src/store.js, src/worker.js
source: where it came from, such as a commit, a pull request, or the owner on a date
checked: 2027-01-31
---

What is so, why, and what to do about it.
```

- Only give a reason that someone stated or the code shows. Otherwise write that the reason is not recorded.
- To change a decision, write a new entry and add `replaced_by: decisions/new-name.md` to the old one.
- Run `npm run memory` afterwards to update the index. Do the same if the index has a merge conflict.
