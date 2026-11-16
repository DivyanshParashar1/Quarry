import { describe, expect, it } from 'vitest';
import { classifyLocationScope, isIndiaLocation, isPlacelessLocation } from './india-location.js';

// Every string below is a real location from the jobs table (2026-11-16).

describe('isIndiaLocation', () => {
  it.each([
    'Bengaluru', 'Bangalore, IND', 'India', 'Noida, Uttar Pradesh', 'Remote - India', 'India, Karnataka, Bangalore',
    'Gurugram', 'Delhi-NCR', 'Mumbai / Bangalore', 'Hyderabad, TS, India', 'IN - Bengaluru', 'IN - HYDERABAD ORION',
    'Remote-India (PEO)', 'Aligarh, Uttar Pradesh', 'Sangareddy, Telangana', 'Chandigarh, Punjab', 'tamil nadu',
    'Bengaluru, Karnataka, India (Hybrid)', 'Virtual, Gurugram, Haryana', 'Remote India', 'INDIA', 'Mohali, IND',
    'Tower 02, Manyata Embassy Business Park, Racenahali & Nagawara Villages. Outer Ring Rd, Bangalore 540065',
  ])('%s is in India', (l) => expect(isIndiaLocation(l)).toBe(true));

  it.each([
    'Lafayette, Indiana', 'Indianapolis, IN', 'State of Indiana, United States of America', 'Remote - Indiana, USA',
    '7551 W Morris St, Indianapolis,IN 46231-1358', 'Jakarta, Indonesia', 'Pakistan - Remote', 'Remote - USA',
    'Remote, Canada', 'London, United Kingdom', 'Hyderabad, Sindh, Pakistan', 'Punjab, Pakistan', 'Remote - IN',
  ])('%s is not in India', (l) => expect(isIndiaLocation(l)).toBe(false));
});

describe('isPlacelessLocation', () => {
  it.each(['Remote', 'Hybrid', 'Distributed', 'In-Office', 'Multiple Locations', 'Remote-Friendly (Travel-Required)', 'Anywhere', 'Remote - IN', 'Hybrid or Remote', 'Asia-Pacific (APAC)'])(
    '%s names no place',
    (l) => expect(isPlacelessLocation(l)).toBe(true),
  );
  it.each(['Remote - OR', 'Remote US', 'Remote - CA', 'US-Remote', 'Remote - US: Select locations', 'Remote, Singapore'])(
    '%s names a place',
    (l) => expect(isPlacelessLocation(l)).toBe(false),
  );
});

describe('classifyLocationScope', () => {
  it('india when any location is in India', () => {
    expect(classifyLocationScope(['Austin, TX', 'Remote India'], null)).toBe('india');
    expect(classifyLocationScope(['Hybrid', 'Remote India'], 'hybrid')).toBe('india');
  });

  it('unclear for remote-style locations with no country', () => {
    expect(classifyLocationScope(['Remote'], 'remote')).toBe('unclear');
    expect(classifyLocationScope(['Remote-Friendly (Travel-Required)'], null)).toBe('unclear');
    expect(classifyLocationScope(['Anywhere'], null)).toBe('unclear');
    expect(classifyLocationScope(['Remote - IN'], 'remote')).toBe('unclear');
    expect(classifyLocationScope([], 'remote')).toBe('unclear');
  });

  it('outside for other places, no location, and placeless non-remote words', () => {
    expect(classifyLocationScope(['Remote - US'], 'remote')).toBe('outside');
    expect(classifyLocationScope(['London, United Kingdom', 'Remote'], null)).toBe('outside');
    expect(classifyLocationScope([], null)).toBe('outside');
    expect(classifyLocationScope([], 'hybrid')).toBe('outside');
    expect(classifyLocationScope(['Hybrid'], 'hybrid')).toBe('outside');
    expect(classifyLocationScope(['Multiple Locations'], null)).toBe('outside');
    expect(classifyLocationScope(['Distributed'], null)).toBe('outside');
    expect(classifyLocationScope(['In-Office'], null)).toBe('outside');
  });
});
