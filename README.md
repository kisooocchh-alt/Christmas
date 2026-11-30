# 🎄 Christmas

A snowy 3D Christmas scene: a spinning, decorated tree, a mailbox with a personal letter for each friend, and a field of tarot-named snowmen that fills up as people read their letters. *Last Christmas* plays in the background.

- **Drag** to spin the tree (it keeps turning on its own).
- **Click the mailbox** → sign in with your name + password → read your letter.
- Press **"I've read it"** → your snowman (named after a tarot card) walks into the snow for everyone to see.
- Signing in as the admin (**Kinson**) opens the mailbox report: who has opened their letter, how many times, when, from which IP address, and who has confirmed.

Built with plain HTML/CSS/JS + [three.js](https://threejs.org) (vendored in `vendor/`). Letters, passwords and the visit log live in Supabase, behind database functions, so nothing private is in this repo.

## Setup

1. **Supabase**: create a free project at [supabase.com](https://supabase.com).
   - SQL Editor → paste [`supabase/schema.sql`](supabase/schema.sql) → Run.
   - SQL Editor → paste the private `seed.sql` (letters + passwords, not in git) → Run.
   - Project Settings → API: copy the **Project URL** and the **anon / publishable key**.
2. Put both values into [`config.js`](config.js).
3. **GitHub Pages**: Settings → Pages → Deploy from branch → `main` / root.

To change letters or passwords later, edit `seed.sql` and run it again; it updates in place.

## Local preview

```sh
python3 -m http.server 8000
# open http://localhost:8000/?demo        (password "demo", fake data)
# open http://localhost:8000/?demo&all    (all 27 snowmen)
```

## Privacy

The admin report logs each visitor's IP address and browser when they open a letter. Only the admin login can read it.
