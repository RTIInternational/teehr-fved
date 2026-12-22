import { createContext, useContext, useState, type PropsWithChildren } from 'react';
import { createStore, useStore, type StateCreator, type StoreApi } from 'zustand';

/**
 * A zustand store that lives as long as its mounted Provider, so a view's
 * selections start afresh on each visit, as with a context and reducer.
 * Components read it through `useStore(selector)`, re-rendering only when
 * what they select changes.
 *
 * @param name Store name for the error thrown outside its Provider
 * @param initializer The store's state and actions, as for zustand's `create`
 */
export const createScopedStore = <T,>(name: string, initializer: StateCreator<T>) => {
  const StoreContext = createContext<StoreApi<T> | null>(null);

  const Provider = ({ children }: PropsWithChildren) => {
    const [store] = useState(() => createStore<T>()(initializer));
    return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  };

  const useScopedStore = <U,>(selector: (state: T) => U): U => {
    const store = useContext(StoreContext);
    if (!store) throw new Error(`${name} must be used within its Provider`);
    return useStore(store, selector);
  };

  return { Provider, useStore: useScopedStore };
};
