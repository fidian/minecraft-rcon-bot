# ../plugins/stats.js

Writes statistics to the console periodically.

## Requires

* Nothing.

## Listens To

* `stats:update` - Emitted when a status update is received. Argument is a key/value object containing the status update. These are collected and written to the console.

## Emits

* Nothing.

## Configuration

```yaml
- import: "../plugins/stats.js"
  config:
      # The interval at which to update the stats.
      # updateIntervalDuration: 15m
```
