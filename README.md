# Storm Drain Trash Trap Monitoring — CASCADE Program

Public dashboard of debris caught by storm drain trash traps in the CASCADE Program.

Live page: https://www.matthewjhoffman.com/cascade-trash-traps/

This repository is the published copy of a static site served by GitHub Pages; don't
edit it here. The source is the Dashboard folder's `static/` directory, and
`data.json` (totals per trap site per month) comes from its `export_static_data.R`.
Every Friday, `PublishStaticDashboard.R` regenerates the data, copies `static/` here,
and commits and pushes.
