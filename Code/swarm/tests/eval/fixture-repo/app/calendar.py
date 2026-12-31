def booked_events(events, start, end):
    """Return events inside the window."""
    return [e for e in events if start <= e.start <= end]
