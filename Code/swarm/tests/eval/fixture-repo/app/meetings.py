def meeting_events(events, floor, ceiling):
    """Return meetings inside the window."""
    return [e for e in events if floor <= e.start <= ceiling]
