# Overrides

A component in this folder replaces Shinuchi's own component with the same name, everywhere on the
site. For example, `PostHeader.astro` here replaces the header of every post. The build log
lists the overrides it found.

To start from Shinuchi's version, run `pnpm shinuchi eject PostHeader`, which copies it here. The
props each component receives stay the same for the whole major version, so an override keeps
working through upgrades.
