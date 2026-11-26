
'use client';

import { createContext, Dispatch, type FormEvent, ReactElement, type ReactNode, SetStateAction, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { Root } from 'react-dom/client';
import type { GridStack as GridStackInstance } from 'gridstack';
import { GridItemHTMLElement, GridStack, useGridStack, type GridStackOptions } from "gridstack/dist/react";
import styles from "./page.module.scss";
import { clsx } from "clsx";
import 'gridstack/dist/gridstack.min.css';
import { Button, createTableColumn, DataGrid, DataGridBody, DataGridCell, DataGridHeader, DataGridHeaderCell, DataGridRow, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, DialogTrigger, Field, Input, Popover, PopoverSurface, PopoverTrigger, PositioningImperativeRef, Skeleton, SkeletonItem, TableCellLayout, TableColumnDefinition, Tooltip } from '@fluentui/react-components';
import Link from 'next/link';
import { PlusIcon } from '@phosphor-icons/react/dist/icons/Plus';
import type { Tool } from '@/lib/store/tool/store';
import { Control, Controller, useForm, useWatch } from 'react-hook-form';
import { addTool, getTools, searchTool, SearchToolResult, setTools, type ToolListItem } from '@/lib/tool.actions';
import type { Tables } from '../../utils/supabase/database.types';
import ImageWrapper from './components/ImageWrapper';
import { type CallbackProps, ToastUi } from './components/Toast';
import { useDialogue } from './components/DialogueUi';
import { CaretLeftIcon, MagnifyingGlassIcon, TrashIcon } from '@phosphor-icons/react';
import { clientDb, ClientDbProps } from '@/lib/clientdb.module';
import { ToolViewportProvider, useToolViewport } from '@/lib/store/tool/ToolViewportContext';
import { useToolStore } from '@/lib/store/tool/provider';
import Logo from './components/Logo';

type ToolFormValues = {
  name: string;
  linkTo: string;
  icon: string;
};

const ItemContent = ({id, name }: {id?:string; name?: string;}) => {
  const {detailsById, errorsById} = useToolViewport();
  const [localToolResult, setLocalToolResult] = useState<{
    id: string;
    detailError: string;
    tool: ToolListItem | null;
  } | null>(null);
  const detailError = id ? errorsById[id] : undefined;
  const localToolResultForCurrentTool =
    localToolResult &&
    localToolResult.id === id &&
    localToolResult.detailError === detailError
      ? localToolResult
      : null;
  const storedInLocalDb = localToolResultForCurrentTool?.tool ?? null;
  const searcheIndexing = useToolStore((state)=>state.toolOffsetsById.get(id||'')?.indexed)

  useEffect(() => {
    let isActive = true;

    if (!id || !detailError) return;

    const toolId = id;
    const toolDetailError = detailError;

    async function loadLocalTool() {
      let localStore: ClientDbProps<
        ToolListItem
      > | null = null;

      try {
        localStore = await clientDb<
          ToolListItem
        >('Nootin').init('personals', 'id', ['name_tool', 'id']);
        if (!isActive) return;
        const result = await localStore.get([toolId]);
        if (result.error) throw new Error(result.error);
        if (isActive) {
          setLocalToolResult({
            id: toolId,
            detailError: toolDetailError,
            tool: result.data?.[0] ?? null,
          });
        }
      } catch (error) {
        console.error(`Échec de la récupération locale de l’outil ${toolId}.`, error);
        if (isActive) {
          setLocalToolResult({ id: toolId, detailError: toolDetailError, tool: null });
        }
      } finally {
        localStore?.close();
      }
    }

    void loadLocalTool();

    return () => {
      isActive = false;
    };
  }, [detailError, id]);

  const details = id ? detailsById[id] : undefined;
  const linkTool = details?.link_tool || storedInLocalDb?.link_tool || '#';
  const iconTool = details?.icon_tool || storedInLocalDb?.icon_tool || '/logo_default.svg';
  const isExternalLink = /^https?:\/\//i.test(linkTool);
  const isLocalLoading = Boolean(
    id && detailError && !localToolResultForCurrentTool,
  );

  if (!details && (!detailError || isLocalLoading)) return (
    <Skeleton animation={'wave'}  aria-label="Loading Content">
      <SkeletonItem shape='square' size={56} />
    </Skeleton>
  );
  return (
    <Tooltip content={name || 'Outils'} relationship="label" >
      <Link
        href={linkTool}
        className={clsx('grid-stack-item-container', searcheIndexing && 'itemIndexed')}
        target={isExternalLink ? '_blank' : undefined}
        rel={isExternalLink ? 'noopener noreferrer' : undefined}
      >
        <ImageWrapper 
          classNameWrapper=''
          isExternal={true} 
          src={iconTool} 
          alt={name ? `Icône ${name}` : 'Icône par défaut'} 
        />
        <div className="name">{name || 'Outils'}</div>
      </Link>
    </Tooltip>
  );
}

type GridWidgetControllerActions = {
  loadTools: (tools: Tool[]) => boolean;
};

const GridWidgetControllerContext = createContext<GridWidgetControllerActions | null>(null);

function useGridWidgetController() {
  const actions = useContext(GridWidgetControllerContext);
  if (!actions) {
    throw new Error('useGridWidgetController doit être utilisé dans GridWidgetController.');
  }
  return actions;
}

const GridWidgetController = ({
  tools,
  autoLoad = false,
  children,
}: {
  tools: Tool[] | undefined;
  autoLoad?: boolean;
  children: ReactNode;
}) => {
  const { addWidget, grid } = useGridStack();
  const gridRef = useRef<GridStackInstance | null>(null);
  const addedToolIds = useRef(new Set<string>());
  const toolElements = useRef(new Map<string, HTMLElement>());
  const setToolOffsets = useToolStore((store) => store.setToolOffsets);
  const {registerToolElement}=useToolViewport()

  useEffect(() => {
    const elements = toolElements.current;
    gridRef.current = grid;

    return () => {
      elements.clear();
      if (gridRef.current === grid) {
        gridRef.current = null;
      }
    };
  }, [grid]);

  const loadTools = useCallback((tools: Tool[]) => {
    if (!gridRef.current) return false;
    let allToolsLoaded = true;

    for (const tool of tools) {
      const id = String(tool.id);
      if (addedToolIds.current.has(id)) continue;
      const item = addWidget({
        id,
        x: tool.position.x,
        y: tool.position.y,
        w: 1,
        h: 1,
        component: 'ItemContent',
        props: {
          id: id,
          name: tool.name_tool,
        },
        
        noResize: true,
      });

      if (!item) {
        allToolsLoaded = false;
        continue;
      }

      addedToolIds.current.add(id);
      toolElements.current.set(id, item);
      registerToolElement(id, item);
    }

    requestAnimationFrame(() => {
      const gridElement = gridRef.current?.el;
      if (!gridElement) return; 

      const gridTop = gridElement.getBoundingClientRect().top;
      const offsets = new Map<string, {offset : number, indexed : boolean}>();
      for (const [id, element] of toolElements.current) {
        offsets.set(id, {offset : element.getBoundingClientRect().top - gridTop, indexed : false});
      }
      setToolOffsets(offsets);
    });

    return allToolsLoaded;
  }, [addWidget, registerToolElement, setToolOffsets]);

  useEffect(() => {
    if (autoLoad && tools) loadTools(tools);
  }, [autoLoad, loadTools, tools]);

  return (
    <GridWidgetControllerContext.Provider value={{ loadTools }}>
      {children}
    </GridWidgetControllerContext.Provider>
  );
};

export default function Board() {
  const [gridOptions] = useState<GridStackOptions>({
    column: 12,
    cellHeight : 100,
    mode: 'float',
    columnOpts: {
      columnWidth : 25,
      columnMax: 12,
      breakpointForWindow: false,
    }
  });
  const ToastRef = useRef<((callbackProps: CallbackProps) => void) | null>(null);
  const [draggedToolId, setDraggedToolId] = useState<string | null>(null);
  const { openDialogue, dialogue } = useDialogue();  
  const setToolOffset = useToolStore((store) => store.setToolOffset);
  const [toolsList, setToolsList] = useState<Record<string, ToolListItem> | null>(null);
  const [loads, setLoads] = useState<{local : boolean, remote:boolean}|null>(null)
  const listKeys = useRef(new Set<string>())

  const dragAction = useCallback(async(_: Event, el: GridItemHTMLElement)=>{
    const node = el.gridstackNode
    const id = node?.id
    const x = el.gridstackNode?.x
    const y = el.gridstackNode?.y
    setDraggedToolId(id||null)
    if (id && el.parentElement) {
      const itemTop = el.getBoundingClientRect().top;
      const gridTop = el.parentElement.getBoundingClientRect().top;
      setToolOffset(String(id), itemTop - gridTop);
    }
    const position = {
      x : !Number(x) ? 0 : Number(x),
      y : !Number(y) ? 0 : Number(y),
    }

    if (!id) {
      openDialogue('La mise à jour a échoué', 'L’identifiant de l’outil est manquant.');
      return;
    }

    let serverError: string;
    try {
      const {error, data} = await setTools(
        {
          column : 'position',
          value : position,
          id
        }
      )

      if (!error && data) return;
      serverError = error || 'Aucune donnée retournée par le serveur.';
    } catch (error) {
      serverError = error instanceof Error ? error.message : String(error);
    }

    let remoteToolsStore: ClientDbProps<
      Pick<Tables<'tool'>, 'id' | 'name_tool' | 'position'>
    > | null = null;
    try {
      remoteToolsStore = await clientDb<
        Pick<Tables<'tool'>, 'id' | 'name_tool' | 'position'>
      >('Nootin').init('remote', 'id', ['name_tool', 'id']);

      const existingResult = await remoteToolsStore.get([id]);
      if (existingResult.error) throw new Error(existingResult.error);

      if (existingResult.data?.length) {
        const updateResult = await remoteToolsStore.update(id, { position });
        if (updateResult.error || !updateResult.data) {
          throw new Error(updateResult.error || 'La position locale n’a pas été mise à jour.');
        }
      } else {
        const name_tool = toolsList?.[id]?.name_tool;
        if (!name_tool) {
          throw new Error(`Le nom de l’outil ${id} est introuvable pour la sauvegarde locale.`);
        }

        const insertResult = await remoteToolsStore.insert([{ id, name_tool, position }]);
        if (insertResult.error || !insertResult.data?.length) {
          throw new Error(insertResult.error || 'L’outil n’a pas été créé dans le stockage local.');
        }
      }

      setToolsList((current) => {
        const previousTool = current?.[id];
        return {
          ...current,
          [id]: {
            ...previousTool,
            id,
            name_tool: previousTool?.name_tool ?? toolsList?.[id]?.name_tool ?? '',
            position,
            status: previousTool?.status ?? 'shared',
            link_tool: previousTool?.link_tool ?? '',
            icon_tool: previousTool?.icon_tool ?? '',
          },
        };
      });
    } catch (error) {
      const localError = error instanceof Error ? error.message : String(error);
      console.error(`Échec de la sauvegarde locale de la position de l’outil ${id}.`, error);
      openDialogue(
        'La mise à jour a échoué',
        `${localError}`,
      );
    } finally {
      remoteToolsStore?.close();
    }
  }, [openDialogue, setToolOffset, toolsList])

  const gridTools = useMemo<Tool[]>(() => {
    if (toolsList === null) return [];
    if (!loads?.local) return [];
    const localTools = Object.values(toolsList).map((tool) => {
      const savedPosition =
        typeof tool.position === 'object' &&
        tool.position !== null &&
        !Array.isArray(tool.position)
          ? tool.position
          : null;

      return {
        id: tool.id,
        name_tool: tool.name_tool,
        link_tool: tool.link_tool ?? undefined,
        icon_tool: tool.icon_tool ?? undefined,
        position: {
          x: typeof savedPosition?.x === 'number' ? savedPosition.x : 0,
          y: typeof savedPosition?.y === 'number' ? savedPosition.y : 0,
        },
      };
    });

    return [...localTools];
  }, [loads?.local, toolsList]);

  useEffect(() => {
    let isActive = true;
    async function fetchTools() {
      
      try {
        const result = await getTools(undefined, true);
        if (!isActive) return;
        if (result.error) {
          openDialogue('La récupération a échoué', result.error);
          return;
        }
        const remoteTools =
          result.data?.filter(item => !listKeys.current.has(item.id)) || [];

        setToolsList((c)=>{
          const previous = {...c}

          for (const item of remoteTools) {
            previous[item.id] = {...item,  status:'shared', link_tool: '', icon_tool:''}
          }
          return previous
        });
        setLoads((c)=>({
          remote : true,
          local : (c && c.local) || false
        }))
      } catch (error) {
        if (!isActive) return;
        const message = error instanceof Error ? error.message : String(error);
        console.error('Échec du chargement des outils.', error);
        openDialogue('La récupération a échoué', message);
        setLoads((c)=>({
          remote : false,
          local : (c && c.local) || false
        }))
      }
    }

    async function fetchLocalTools() {
      try{
        const localToolsStore = await clientDb<ToolListItem>('Nootin').init('personals', 'id', ['name_tool', 'id']);
        const remoteToolsStore = await clientDb<Pick<Tables<'tool'>, 'id' | 'name_tool' | 'position'>>('Nootin').init('remote', 'id', ['name_tool', 'id']);
        const {data: localTools} = await localToolsStore.get()
        const {data: remoteTools} = await remoteToolsStore.get()
        if (!isActive) return;
        if (localTools) {
          for (const tool of localTools) listKeys.current.add(tool.id);
          setToolsList((current)=>{
            const next = {...current}
            for (const tool of localTools) {
              next[tool.id] = tool
            }
            return next
          })
        }
        if (remoteTools) {
          for (const tool of remoteTools) listKeys.current.add(tool.id);
          setToolsList((current)=>{
            const next = {...current}
            for (const tool of remoteTools) {
              next[tool.id] = { ...tool, status:'shared', link_tool: '', icon_tool:'' }
            }
            return next
          })
        }
        setLoads((c)=>({
          local:true,
          remote : (c ? c.remote : false)
        }))
      }catch(error) {
        if (!isActive) return;
        const message = error instanceof Error ? error.message : String(error);
        console.error('Échec du chargement local des outils.', error);
        openDialogue('La récupération locale a échoué', message);
        setLoads((c)=>({
          local:false,
          remote : (c ? c.remote : false)
        }))
      }
    }
    void fetchLocalTools();
    void fetchTools();
    return () => {
      isActive = false;
    };
  }, [openDialogue]);

  return (
      <div className={clsx(styles['board-wrapper'], 'board-wrapper')}>
      <ToolViewportProvider>
          <GridStack options={gridOptions} onDragStop={dragAction} components={{ItemContent}}>
          <GridWidgetController autoLoad tools={gridTools}>
            <ActionsButtons />
          </GridWidgetController>
        </GridStack>
      </ToolViewportProvider>
      <DeleteToolManager draggedToolId={draggedToolId} />
      <div className={clsx('overlay', !loads || !loads?.remote ? null : styles['hide'])}>
        <div className="content">
          <Logo animation className={clsx(styles['logo-animation'])} />
        </div>
      </div>
      <ToastUi toasterId="my-toaster" notifyCallback={ToastRef} />
      {dialogue}
    </div>
  );
}

type ActionsVariants = 'search' | null

export function ActionsButtons() {
  const { loadTools } = useGridWidgetController();
  const { grid } = useGridStack();
  const roots = useRef<Map<HTMLElement, Root>>(new Map());
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);  
  const [isPending, startTransition] = useTransition();
  const ToastRef = useRef<((callbackProps: CallbackProps) => void) | null>(null);
  const { control, handleSubmit, reset, formState: { errors } } = useForm<ToolFormValues>({
    defaultValues: { name: 'Nike', linkTo: 'https://www.nike.com/', icon: 'https://pngimg.com/uploads/nike/nike_PNG18.png' },
  });
  const toolStoreRef = useRef<ClientDbProps<ToolListItem> | null>(null)
  const [variants, setVariant] = useState<ActionsVariants>(null)

  const  getVisibleCenterPosition = useCallback(() : Tool['position'] | null => {
    if (!grid) return null;

    const gridRect = grid.el.getBoundingClientRect();
    const visibleTop = Math.max(gridRect.top, 0);
    const visibleBottom = Math.min(gridRect.bottom, window.innerHeight);
    if (visibleBottom <= visibleTop) return null;

    const visibleCenterY = (visibleTop + visibleBottom) / 2;
    const cell = grid.getCellFromPixel({
      top: visibleCenterY + window.scrollY,
      left: gridRect.left + gridRect.width / 2 + window.scrollX,
    }, true);

    return {
      x: 6,
      y: Math.max(0, cell.y - 1),
    };
  }, [grid])

  useEffect(() => {
    let isActive = true;
    const effectRoots = roots.current;

    async function initializeLocalStore() {
      try {
        const toolStore = await clientDb<ToolListItem>('Nootin').init('personals', 'id', ['name_tool', 'id']);
        if (!isActive) {
          toolStore.close();
          return;
        }
        toolStoreRef.current = toolStore;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('Échec de l’initialisation du stockage local des outils.', error);
        if (isActive) setSubmitError(`Le stockage local est indisponible. ${message}`);
      }
    }

    void initializeLocalStore();
    return () => {
      isActive = false;
      toolStoreRef.current?.close();
      toolStoreRef.current = null;
      effectRoots.forEach(root => root.unmount());
      effectRoots.clear();
    };
  }, []);

  const handleAddTool = useCallback(async (values: ToolFormValues) => {
    setSubmitError(null);
    const position = getVisibleCenterPosition();
    if (!position) {
      const message = 'La grille doit être visible pour placer le nouvel outil.';
      setSubmitError(message);
      ToastRef.current?.({
        title: 'Placement impossible',
        message,
        intent: 'error',
      });
      return;
    }

    let addToolResult: Awaited<ReturnType<typeof addTool>>;
    try {
      addToolResult = await addTool({
        name_tool: values.name,
        link_tool: values.linkTo,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Échec de la création de l’outil.', error);
      setSubmitError(`La création du tool a échoué. ${message}`);
      ToastRef.current?.({
        title: 'Erreur',
        message: `La création du tool a échoué. ${message}`,
        intent: 'error',
      });
      return;
    }

    const { data: createdTool, error: addToolError } = addToolResult;

    if (addToolError || !createdTool) {
      setSubmitError(addToolError || 'La création du tool a échoué.');
      ToastRef.current?.({
        title : "Erreur",
        message: `La créations de l'outil à échouer. ${addToolError}`,
        intent: 'error',
      });
      return;
    }

    const localStore = toolStoreRef.current;
    if (!localStore) {
      const message = 'L’outil a été créé sur le serveur, mais le stockage local n’est pas initialisé.';
      setSubmitError(message);
      ToastRef.current?.({
        title: 'Erreur de sauvegarde locale',
        message,
        intent: 'error',
      });
      return;
    }

    let insertResult: Awaited<ReturnType<typeof localStore.insert>>;
    try {
      insertResult = await localStore.insert([{
          id: createdTool.id,
          name_tool: createdTool.name_tool,
          status: createdTool.status,
          icon_tool: createdTool.icon_tool,
          position,
          link_tool: createdTool.link_tool
        }]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Échec de la sauvegarde locale de l’outil.', error);
      const errorMessage = `L’outil a été créé sur le serveur, mais la sauvegarde locale a échoué. ${message}`;
      setSubmitError(errorMessage);
      ToastRef.current?.({
        title: 'Erreur de sauvegarde locale',
        message: errorMessage,
        intent: 'error',
      });
      return;
    }

    const { error: insertError, data: insertedData } = insertResult;
    if (insertError || !insertedData) {
      const message = insertError || "L'outil a été créé sur le serveur, mais n'a pas pu être sauvegardé localement.";
      setSubmitError(message);
      ToastRef.current?.({
        title: "Erreur de sauvegarde locale",
        message,
        intent: 'error',
      });
      return;
    }

    const tool: Tool = {
      id: createdTool.id,
      name_tool: createdTool.name_tool,
      link_tool: createdTool.link_tool ?? undefined,
      icon_tool: createdTool.icon_tool ?? undefined,
      position,
    };
    if (!loadTools([tool])) {
      const message = 'L’outil a été sauvegardé, mais n’a pas pu être ajouté à la grille.';
      setSubmitError(message);
      ToastRef.current?.({
        title: 'Erreur d’affichage',
        message,
        intent: 'error',
      });
      return;
    }

    reset();
    setDialogOpen(false);
    
  }, [getVisibleCenterPosition, toolStoreRef, loadTools])

  const submitToolForm = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    startTransition(async () => {
      await handleSubmit(handleAddTool)(event);
    });
  }, [handleSubmit,handleAddTool])

   if (variants === 'search') return <ActionsSearchVariant applyVariant={setVariant} />

  return (
    <div className={clsx(styles['btn-actions-wrapper'], 'py-2 lg-py-3 px-2')}>
      <Dialog open={dialogOpen} onOpenChange={(_, data) => setDialogOpen(data.open)}>
      <DialogTrigger disableButtonEnhancement>
        <Button 
          appearance="outline" name="addbloc"
          icon={<PlusIcon />} 
          className={clsx(styles['btn-actions'], styles['active'])}
        />
      </DialogTrigger>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Ajouter un outil</DialogTitle>
          <DialogContent className={clsx(styles['add-dialog'])}>
            <Preview control={control} />
            <div className={clsx(styles['form-wrapper'])}>
              {submitError && <div role="alert">{submitError}</div>}
              <form id="add-tool-form" className={clsx(styles['form_add_tool'])} onSubmit={submitToolForm}>
                <Controller
                  name="name"
                  control={control}
                  rules={{ required: 'Le nom est requis.' }}
                  render={({ field }) => (
                    <Field label="Nom" required validationMessage={errors.name?.message}>
                      <Input {...field} size='large' value={field.value} placeholder="Nom de l’outil" />
                    </Field>
                  )}
                />
                <Controller
                  name="linkTo"
                  control={control}
                  rules={{ required: 'Le lien est requis.' }}
                  render={({ field }) => (
                    <Field label="Lien" required validationMessage={errors.linkTo?.message}>
                      <Input {...field} size='large' value={field.value} type="url" placeholder="https://www.nike.com/" />
                    </Field>
                  )}
                />
              </form>
            </div>
          </DialogContent>
          <DialogActions className={styles['form-actions']} fluid>
            <Button appearance="primary" size="large" className={clsx(styles['form_add_tool_actions'])} type="submit" form="add-tool-form" disabled={isPending}>
              {isPending ? 'Ajout…' : 'Ajouter'}
            </Button>
            <Button appearance="secondary" className={clsx(styles['form_add_tool_actions'])} size="large" type='reset' onClick={() => reset({ name: '', linkTo: '', icon: '' })} form="add-tool-form">Initialiser</Button>
            <DialogTrigger disableButtonEnhancement>
              <Button appearance="secondary" className={clsx(styles['form_add_tool_actions'])} size="large">Annuler</Button>
            </DialogTrigger>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
    <div className="">
      <Button 
          appearance="outline" name="addbloc"
          icon={<MagnifyingGlassIcon weight="fill" />} 
          className={clsx(styles['btn-actions'])}
          onClick={()=>setVariant('search')}
        />
    </div>
    <ToastUi toasterId="my-toaster" notifyCallback={ToastRef} />
    </div>
    
  );
}

type ToolItem = Pick<ToolListItem, 'id' | 'name_tool'> & {icon : ReactElement} ;

function ActionsSearchVariant({applyVariant}:{applyVariant:Dispatch<SetStateAction<ActionsVariants>>}) {
  const { control, handleSubmit, watch, reset, formState: { errors } } = useForm<{ hint: string }>({
    defaultValues: { hint: '' },
  });
  const hint = watch('hint', '')
  const [isPending, startTransition] = useTransition()
  const [list, setList] = useState<SearchToolResult[] | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const { grid } = useGridStack()
  const clientDbRef = useRef<ClientDbProps<ToolListItem> | null>(null)
  const toolsById = useToolStore((state)=>state.toolOffsetsById)
  const setIndexingIds = useToolStore((state)=> state.setToolIndexing)

  const datas = useMemo(() : ToolItem[] | [] =>{
    if (!list) return []
    
    return list.map(item=>(
      {
        id : item.id,
        name_tool : item.name_tool,
        icon : (<ImageWrapper 
          src={ `https://www.google.com/s2/favicons?domain=${encodeURIComponent(item.url_root_tool || '')}&sz=128` || '/logo.svg'}
          alt=''
          classNameWrapper={styles.icon}
          isExternal
        />)
      }
    ))
  }, [list])

  useEffect(()=>{
    let isActive = true

    async function init() {
      try {
        const database = await clientDb<ToolListItem>('Nootin')
          .init('personals', 'id', ['name_tool', 'id'])

        if (!isActive) {
          database.close()
          return
        }

        clientDbRef.current = database
      } catch (error) {
        console.error('Impossible d’initialiser la base de données locale des outils.', error)
      }
    }

    void init()
    return () => {
      isActive = false
      clientDbRef.current?.close()
      clientDbRef.current = null
    }
  },[])

  /*
   * Ancienne version conservée à ta demande :
   * const matchTools = useCallback(async (values : {hint : string})=>{
   *   const s = values.hint.trim()
   *   if (!s) return
   *   setHasSearched(true)
   *   setSearchError(null)
   *   setList(null)
   *   let Searcherror : string|null = null
   *   const clientDB = CLIENT_DB.current
   *   try {
   *     const {data, error} = await searchTool(s)
   *
   *     try {
   *       const responses = await Promise.allSettled([
   *         searchTool(s),
   *         clientDB?.find(s)
   *       ]);
   *       const isError = responses.map(response => {
   *         if (response.status !== "fulfilled") return false
   *         const verify = response.value?.error != null
   *         if (Searcherror == null && verify) return console.error(response.value?.error || 'Recherche à échoué');
   *         const data = response.value?.data
   *         if (data) {
   *           setList(data)
   *         }
   *         return response.value?.error != null
   *       })
   *     } catch (error) {
   *     }
   *
   *     if (error) {
   *       setSearchError(error)
   *       return
   *     }
   *
   *     if (!data || data.length==0) return
   *     setList(data)
   *     const idsIndexed = data.map(value=>value.id)
   *     setIndexingIds(idsIndexed, true)
   *   } catch (error) {
   *   }
   * },[])
   */
  const matchTools = useCallback(async (values : {hint : string})=>{
    const searchTerm = values.hint.trim()
    if (!searchTerm) return

    setHasSearched(true)
    setSearchError(null)
    setList(null)

    const localSearch = clientDbRef.current
      ? clientDbRef.current.find(searchTerm)
      : Promise.resolve({
          data: null,
          error: 'La base de données locale n’est pas encore disponible.',
        })
    const [remoteResult, localResult] = await Promise.allSettled([
      searchTool(searchTerm),
      localSearch,
    ])

    const remoteData =
      remoteResult.status === 'fulfilled' && !remoteResult.value.error
        ? remoteResult.value.data
        : null  
    const localData =
      localResult.status === 'fulfilled' && !localResult.value.error
        ? localResult.value.data
        : null

    const hasRemoteData = remoteData !== null
    const hasLocalData = localData !== null

    if (!hasRemoteData && !hasLocalData) {
      const remoteError = remoteResult.status === 'rejected'
        ? remoteResult.reason instanceof Error
          ? remoteResult.reason.message
          : String(remoteResult.reason)
        : remoteResult.value.error ?? 'Aucun résultat exploitable reçu du serveur.'
      const localError = localResult.status === 'rejected'
        ? localResult.reason instanceof Error
          ? localResult.reason.message
          : String(localResult.reason)
        : localResult.value.error ?? 'Aucun résultat exploitable reçu de la base locale.'

      setSearchError(`La recherche a échoué : ${remoteError}. ${localError}.`)
      return
    }

    const resultsById = new Map(
      (remoteData ?? []).map((tool) => [tool.id, tool]),
    )
    for (const {id, name_tool, link_tool} of localData ?? []) {
      if (!resultsById.has(id)) {
        resultsById.set(id, {id, name_tool, url_root_tool: link_tool})
      }
    }

    const results = [...resultsById.values()]
    setList(results)
    setIndexingIds(results.map(({id}) => id), true)
  },[setIndexingIds])

  const scrollEffect = useCallback((id : string)=>{
    const gridElement = grid?.el;
    if (!gridElement) return;

    const gridTop = gridElement.getBoundingClientRect().top;
    const itemTop =toolsById.get(id)?.offset || 0;

    if (itemTop === undefined) return;

    const targetTop =
      window.scrollY +
      gridTop +
      itemTop -
      window.innerHeight / 2;

    window.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [grid, toolsById])

  const handleFormSubmit = useCallback((event : FormEvent<HTMLFormElement>)=>{
    event.preventDefault()
    if (isPending) return;
    startTransition(async ()=>{
      await handleSubmit(matchTools)(event)
    })
  },[handleSubmit, isPending, matchTools])
  return (<>
    <div className={clsx(styles['btn-actions-wrapper'], 'py-2 lg-py-3 px-2')}>
      <div className={styles['btn-back-from-search']} onClick={()=> {setIndexingIds([], false); return applyVariant(null)}}><CaretLeftIcon size={32} weight="bold" /></div>
      <form action="" onSubmit={handleFormSubmit} className={styles.s_form}>
        <Controller 
          name='hint'
          control={control}
          render={({field})=>(
            <Field>
              <Input {...field} size='large' appearance={'underline'} value={field.value} />
            </Field>
          )}
        />
        <Button appearance={"transparent"} type='submit' icon={<MagnifyingGlassIcon size={32} />} />
      </form>
      {hasSearched && (
      <div className={clsx(styles["results-view"])} aria-live="polite">
          {isPending ? (
            <div className={clsx('pt-4 pb-4 py-4 px-4', styles['message'])}>
              <svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24">
                <path d="M0 0h24v24H0z" fill="none" />
                <g>
                  <circle cx="3" cy="12" r="2" fill="currentColor" />
                  <circle cx="21" cy="12" r="2" fill="currentColor" />
                  <circle cx="12" cy="21" r="2" fill="currentColor" />
                  <circle cx="12" cy="3" r="2" fill="currentColor" />
                  <circle cx="5.64" cy="5.64" r="2" fill="currentColor" />
                  <circle cx="18.36" cy="18.36" r="2" fill="currentColor" />
                  <circle cx="5.64" cy="18.36" r="2" fill="currentColor" />
                  <circle cx="18.36" cy="5.64" r="2" fill="currentColor" />
                  <animateTransform attributeName="transform" dur="1.5s" repeatCount="indefinite" type="rotate" values="0 12 12;360 12 12" />
                </g>
              </svg>
              <span>Recherche en cours…</span>
            </div>
          ) : searchError ? (
            <div role="alert">{searchError}</div>
          ) : datas.length > 0 ? (
              <DataGrid
                items={datas}
                columns={columns}
                sortable
                getRowId={(item) => item.id}
                style={{ minWidth: "550px" }}
              >
                <DataGridBody<ToolItem>>
                  {({ item, rowId }) => (
                    <DataGridRow<ToolItem>
                      key={rowId}
                    >
                      {({ renderCell }) => (
                        <DataGridCell style={{cursor : 'pointer'}} onClick={()=>scrollEffect(item.id)}>{renderCell(item)}</DataGridCell>
                      )}
                    </DataGridRow>
                  )}
                </DataGridBody>
              </DataGrid>
          ) : (
            <div className={clsx('pt-4 pb-4 py-4 px-4', styles['message'])}> <span>Aucun outil trouvé</span> </div>
          )}
      </div>
      )}
    </div>
    
  </>)
} 



const columns: TableColumnDefinition<ToolItem>[] = [
  createTableColumn<ToolItem>({
    columnId: "file",
    renderCell: (item) => {
      return (
        <> 
          <TableCellLayout media={item.icon || ''}>
            {item.name_tool}
          </TableCellLayout>
        </>
      );
    },
  }),
];

function Preview({ control }: { control: Control<ToolFormValues> }) {
  const url = useWatch({
    control,
    name: 'linkTo',
    defaultValue: '',
  });
  const hostnameMatch =
    typeof url === 'string'
      ? url.trim().match(
          /^https?:\/\/(?:[^@/?#\s]+@)?(\[[^\]]+\]|[^:/?#\s]+)(?::\d+)?(?:[/?#]|$)/i,
        )
      : null;
  const domain = hostnameMatch?.[1] ?? '';

  const logo = domain
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`
    : '/logo.svg';

  if (!hostnameMatch) return (<>
    {domain}
    <Skeleton animation={"wave"} >
      <SkeletonItem shape='square' size={48} />
    </Skeleton>
  </>
  )

  return (
    <div className={clsx(styles['preview-wrapper'])}>
      <ImageWrapper src={logo} alt="" isExternal={Boolean(domain)} />
      <div className="name" />
    </div>
  );
}

interface DeleteToolManagerProps {
  draggedToolId: string | null;
}

function DeleteToolManager({ draggedToolId }: DeleteToolManagerProps) {

  const { openDialogue , dialogue} = useDialogue();

  function handleDeleteTool() {
    if (draggedToolId === null) {
      openDialogue('Aucun outil sélectionné', 'Déplacez un outil avant de demander sa suppression.');
      return;
    }
    openDialogue('Supprimer un outil', `Etes-vous sûr de vouloir supprimer l'outil avec l'identifiant ${draggedToolId} ? Cette action est irréversible.`);
  }

  return (<>
    <div className="">
      <Button appearance="primary" size="large" icon={<TrashIcon size={32} weight="fill" />} className={clsx('btn btn-danger')}
        onPointerUp={()=>handleDeleteTool()}
        onPointerDown={()=>handleDeleteTool()}
      />
    </div>
    {dialogue}
  </>)  
}
