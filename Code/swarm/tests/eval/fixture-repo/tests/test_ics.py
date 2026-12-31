import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from app.ics import window_events


class WindowEventsTest(unittest.TestCase):
    def test_ignores_none_entries(self):
        class Event:
            def __init__(self, start):
                self.start = start

        events = [None, Event(5)]
        out = window_events(events, 0, 10)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0].start, 5)


if __name__ == '__main__':
    unittest.main()
