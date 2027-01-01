# mailbox-common

The rules of the files of an SFTP mailbox (`mailboxes/<zone>-<program>/zone.json` and `<programme>.json` of the host
repository), for the backend and the pages of the console. Pure TypeScript with no dependency; it runs in the browser.

- `types.ts`: the files, the edits, and `PROBLEM_KEYS`: every reason to refuse. A problem is a key and its values, never
  a sentence: the pages have the texts.
- `rules.ts`: `problemsOfTexts(texts)` for files as git has them, `problems(parts)` for objects, `parseFile`, `sshKey`,
  `publicKeyProblem`, and `room(parts, programme)`: the space of a programme, in MB.
- `host.ts`: what the host does with a file besides the rules. `oversize(file)` and `sizeOf(file)`: its size for the host.
  `hostText(raw)`: the text whose sha256 the host publishes as the digest of the file; `hostDigests.json` has digests made by
  Python. `isMailbox(zone, program)`: if they can have a mailbox.
- `edits.ts`: `applyEdits(file, edits)` and `titleOf(part, edits, file)`, the title of the pull request. `file` is the one
  before the edits: give it always, or the title does not name the mailbox and marks a key that was there already.
  The marks say what somebody can do and could not do before: `[new programme]` (it had no space, so its users could not
  sign in), `[new user]`, `[new key]` (of a user who was there), `[can send]`, `[can take]` and `[archive key]`.
  A user who is taken out and added again counts as another person. `marksBetween`, `otherKeys` and `titleStart` make the
  same title for a file that comes back.

```ts
const read = parseFile(bytes); // { file } or { problem }
const done = applyEdits(read.file, edits); // { file } or { problem, index }: the edit that cannot be done
const bad = problems({ ...parts, sirtap: done.file }); // {} when everything is good
```

`applyEdits` only sees that what an edit names is there. The result always goes through `problems`, with all the files.
An edit of the wrong shape (`limits_mb` or `members` that is not an object, for example) may throw: the backend checks the
shape of what the browser sends first.

`space.set` has the limits of all the programmes of `zone.json`. One that is missing is refused (`edit.programmeMissing`),
because without a limit it would be out of the mailbox: no edit takes a programme out. The `index` of `user.key.remove`
counts after the earlier edits; send also `key`, the key that the person saw, so that another one is never removed.

## The same answer as the library

The authority is `mailboxlib.py`, that the host and the VM use. `src/cases.json` has files and which of them it refuses, and
the tests must answer the same. When the library changes, make it again, and then make the tests pass:

```sh
python3 -I scripts/mailbox-cases.py <host repository>/configuration/mailboxlib.py
```

`library` in `cases.json` is the sha256 of the library that answered, the one of `mailboxlib.lock` in the host repository.

## What is not the same

What the library may refuse and this package does not see:

- **The disk.** The limits of all the programmes must fit in the disk of the mailbox (`share`). Only the VM knows its size.
- **What is inside an OpenPGP key.** As in the library, only its frame is looked at. Neither of the two checks the checksum
  or the packets: that is for `gpg` in the VM.
- **Bytes that are not UTF-8**, when a file is given as a text that was decoded before. Give the bytes to `parseFile` or
  `problemsOfTexts`: then they are refused.
- **A number written as `1.0` or `1e3`**, when `problems` gets the result of `JSON.parse`, where it is a 1 already. The same for
  a field that is there twice. Read the files of git with `parseFile`.
- **The names of the host.** That the zone and the programme are in `network.toml`, and that `zone`, `program` and `part` are those
  of the folder and the file. `problems` compares `part` with the key that it is given, and the files with each other.

`file.tooLarge` is of the host, not of the library, so it is not in the cases. The host does not read a file over 1 MB
(`parseFile` says it), and refuses one over 256 KB as it writes it, with no spaces and in ASCII. **`problems` does not see the
second one**: call `oversize(file)` too.

What this package refuses and the host may accept:

- **A key in two programmes.** The host leaves it to the programme that had it before. The console does not know what was
  applied, so it refuses both files.
- **A programme beside a refused `zone.json`.** It has no limit then, so it is refused too. The host goes on with the last good
  `zone.json`.

A name that is a whole number (`7`) is good, but JavaScript puts these first: when the console writes the file, their lines
move. It means the same.
