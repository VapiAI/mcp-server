# `get_simulation_run`

`get_simulation_run` takes the run's `id` and returns the first 100 item summaries, with API pagination
metadata in `itemsMetadata` and `itemsTruncated: true` when more items exist.
Legacy array responses are also supported. Use `get_simulation_run_item` for
the full details of a known item.
