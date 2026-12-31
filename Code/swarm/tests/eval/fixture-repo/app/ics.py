def window_events(events, floor, ceiling):
    """Keep events inside [floor, ceiling]."""
    return [e for e in events if floor <= e.start <= ceiling]
