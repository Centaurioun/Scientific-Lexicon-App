import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DisclosureButton } from '@/components/DisclosureButton';
import { ToggleButton } from '@/components/ToggleButton';

describe('DisclosureButton', () => {
  it('renders a native button with aria-expanded="false" and omits aria-controls when collapsed', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DisclosureButton,
        {
          expanded: false,
          controlsId: 'details-panel',
          className: 'btn btn-sm',
          'data-testid': 'disclosure-trigger',
        } as React.ComponentProps<typeof DisclosureButton> & { 'data-testid': string },
        'Show Details',
      ),
    );

    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-controls=');
    expect(html).toContain('class="btn btn-sm"');
    expect(html).toContain('data-testid="disclosure-trigger"');
    expect(html).toContain('>Show Details</button>');
  });

  it('renders aria-expanded="true" and attaches aria-controls when expanded with controlsId', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DisclosureButton,
        {
          expanded: true,
          controlsId: 'details-panel',
          className: 'btn btn-sm',
          disabled: true,
        },
        'Hide Details',
      ),
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="details-panel"');
    expect(html).toContain('disabled=""');
  });

  it('omits aria-controls when expanded is true but controlsId is not provided', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        DisclosureButton,
        {
          expanded: true,
        },
        'Toggle',
      ),
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('aria-controls=');
  });
});

describe('ToggleButton', () => {
  it('renders aria-pressed="false" without btn-primary when not pressed', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ToggleButton,
        {
          pressed: false,
          className: 'btn btn-sm btn-compact',
          'data-testid': 'toggle-btn',
        } as React.ComponentProps<typeof ToggleButton> & { 'data-testid': string },
        'Accept',
      ),
    );

    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('class="btn btn-sm btn-compact"');
    expect(html).not.toContain('btn-primary');
    expect(html).toContain('data-testid="toggle-btn"');
  });

  it('synchronizes aria-pressed="true" with default btn-primary class when pressed', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ToggleButton,
        {
          pressed: true,
          className: 'btn btn-sm btn-compact',
        },
        'Accept',
      ),
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="btn btn-sm btn-compact btn-primary"');
  });

  it('supports a custom activeClassName when pressed', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ToggleButton,
        {
          pressed: true,
          className: 'btn',
          activeClassName: 'btn-active-custom',
        },
        'Custom',
      ),
    );

    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('class="btn btn-active-custom"');
    expect(html).not.toContain('btn-primary');
  });
});
