// Minimal local typing for react-cytoscapejs (no DefinitelyTyped package).
//
// The component signature mirrors what we actually use in SyncGraph.tsx —
// elements, layout, stylesheet and the imperative `cy(core)` callback to
// register listeners.

declare module 'react-cytoscapejs' {
  import type { CSSProperties, ComponentType } from 'react';
  import type {
    Core,
    ElementDefinition,
    LayoutOptions,
    Stylesheet,
  } from 'cytoscape';

  export interface CytoscapeComponentProps {
    elements: ElementDefinition[];
    layout?: LayoutOptions;
    stylesheet?: Stylesheet[] | string;
    style?: CSSProperties;
    className?: string;
    cy?: (cy: Core) => void;
    minZoom?: number;
    maxZoom?: number;
    zoom?: number;
    pan?: { x: number; y: number };
    autoungrabify?: boolean;
    autounselectify?: boolean;
    boxSelectionEnabled?: boolean;
    wheelSensitivity?: number;
  }

  const CytoscapeComponent: ComponentType<CytoscapeComponentProps> & {
    normalizeElements: (elements: {
      nodes?: ElementDefinition[];
      edges?: ElementDefinition[];
    }) => ElementDefinition[];
  };

  export default CytoscapeComponent;
}
