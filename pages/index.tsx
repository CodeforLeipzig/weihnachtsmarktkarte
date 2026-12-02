import type { NextPage } from "next";
import dynamic from "next/dynamic";

import { useEffect, useRef, useState } from "react";
// import { snowStorm } from '@lib/snowstorm'

import { useRouter } from "next/router";
import { Head } from "@components/Head";

import { MapComponent } from "@components/Map";
import { SidebarWrapper } from "@components/Sidebar/SidebarWrapper";
import { SidebarMarket } from "@components/Sidebar/SidebarMarket";
import { SidebarContentInfo } from "@components/Sidebar/SidebarContentInfo";
import { SidebarContentFilter } from "@components/Sidebar/SidebarContentFilter";

import { Filter, Info } from "@components/Icons";
import { SidebarNav } from "@components/Sidebar/SidebarNav";
import { MapNav } from "@components/MapNav";

import { SnowNav } from "@components/SnowNav";
import { IntroModal } from "@components/IntroModal";

import { WeatherOverlay } from "@components/WeatherOverlay";

import { getMapData } from "@lib/loadMapData";
import { filterMarkets } from "@lib/filterMarkets";

import { AudioEntry } from "@components/MusicPlayer";

import { InitialAudioContext } from "@lib/hooks/useAudio/InitialAudioContext";
import { SidebarContext, SidebarType } from "@components/Sidebar/SidebarNav/SidebarContext";

const MusicPlayerOverlay = dynamic(
  () => import("@components/MusicPlayer"),
  { ssr: false },
);

const tracks: Array<AudioEntry> = require("@lib/audio.json");

export async function getStaticProps() {
  const mapData = getMapData();
  return mapData;
}

const navViews = [
  {
    value: "filter",
    name: "filter",
    icon: <Filter />,
    mobileHeight: "half",
  },
  {
    value: "info",
    name: "information",
    icon: <Info />,
    mobileHeight: "full",
  },
];

const MapSite: NextPage = (mapData: any) => {
  const { pathname, query, replace, isReady } = useRouter();
  let [modalOpen, setModalOpen] = useState(false);
  const [marketId, setMarketId] = useState<string | number | null>(null);
  const [marketData, setMarketData] = useState<any>();
  const [marketFilterInternational, setMarketFilterInternational] = useState<
    boolean
  >(false);
  const [marketFilterAccessible, setMarketFilterAccessible] = useState<boolean>(
    false,
  );
  const [marketFilterCosts, setMarketFilterCosts] = useState<boolean>(false);
  const [marketFilterDate, setMarketFilterDate] = useState<Date | undefined>(
    undefined,
  );
  const [marketFilterTime, setMarketFilterTime] = useState<boolean>(false);
  const [marketFilterAction, setMarketFilterAction] = useState<boolean>(false);
  const [marketFilterTrain, setMarketFilterTrain] = useState<boolean>(false);
  const [marketFilterFulltext, setMarketFilterFulltext] = useState<any>({
    searchInName: true,
    searchInDescription: true,
    searchInStreet: true,
    searchInDistrict: true,
    searchInCity: true,
    searchInOrganizer: true,
  });

  const [navView, setNavView] = useState<"filter" | "info">("filter");
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState<boolean>(false);
  const [rightSidebarOpen, setRightSidebarOpen] = useState<SidebarType>(SidebarType.NONE);
  const [sidebarInfoOpen, setSidebarInfoOpen] = useState<boolean>(false);
  const [mobileHeight, setMobileHeight] = useState<"half" | "full">("half");

  const [zoomToCenter, setZoomToCenter] = useState<number[]>([0, 0]);
  const [mapZoom, setMapZoom] = useState<number>(10);

  const [marketsData, setMarketsData] = useState<any>(mapData.markets);

  // tracks whether the initial query was handled, so the splash is only
  // shown once on first load without a valid id – not on later re-runs
  // (e.g. after closing the sidebar rewrites the query)
  const introHandled = useRef(false);

  // when the query string is read check if we have an id
  useEffect(() => {
    if (!isReady) return;
    const queryId = Number(query.id);
    const allowedId = mapData.allowedIds.includes(queryId);
    if (Boolean(query.id) && allowedId && queryId !== marketId) {
      // look up in the full (unfiltered) market list, the filtered
      // marketsData state may not contain the market yet
      const queriedMarket = mapData.markets.filter(
        (d: any) => Number(d.id) === queryId
      )[0];
      // make 2X sure we have the data
      if (queriedMarket) {
        introHandled.current = true;
        setMarketId(queryId);
        setMarketData(queriedMarket);
        setModalOpen(false);
        setZoomToCenter([queriedMarket.lng, queriedMarket.lat]);
        setMapZoom(11);
      }
    } else if (!introHandled.current) {
      introHandled.current = true;
      setModalOpen(true);
    }
  }, [isReady, query.id]);

  // when the id changes -> open the sidebar and set the query
  useEffect(() => {
    setSidebarInfoOpen(marketId === null ? false : true);
    if (isReady) {
      replace({ pathname, query: { id: marketId } }, undefined, {
        shallow: true,
      });
    }
  }, [marketId]);

  // load snow on first load
  useEffect(() => {
    setMarketFilterDate(new Date());
    if (typeof window !== "undefined") {
      const w = window as any;
      let booted = false;

      const bootSnow = () => {
        if (booted || !w.snowStorm) return;
        booted = true;
        // If the script was already injected before (client-side navigation
        // back to this page), reuse the existing instance instead of
        // re-executing the script - a second execution replaces the global
        // snowStorm object while stale loops still run, which crashes with
        // "Cannot read properties of undefined (reading 'active')".
        if (w.snowStorm.flakes && w.snowStorm.flakes.length > 0) {
          // instance already initialized -> reset it so it re-attaches
          // to the fresh #snowId container and restarts cleanly
          w.snowStorm.stop();
          w.snowStorm.flakes = [];
          w.snowStorm.targetElement = "snowId";
          w.snowStorm.disabled = 0;
          w.snowStorm.timer = null;
        }
        w.snowStorm.start();
      };

      let script = document.querySelector<HTMLScriptElement>(
        'script[src="snowstorm.js"]'
      );
      if (!script) {
        script = document.createElement("script");
        script.src = "snowstorm.js";
        script.async = true;
        script.addEventListener("load", () => setTimeout(bootSnow, 200));
        document.body.appendChild(script);
        // fallback in case the load event already fired (cached script)
        setTimeout(bootSnow, 1000);
      } else {
        // script already in the DOM (client-side navigation back) -> boot now
        setTimeout(bootSnow, 100);
      }

      return () => {
        // stop the snow animation when leaving the map page
        if (w.snowStorm) {
          w.snowStorm.stop();
        }
      };
    }
  }, []);

  // when any filter is changed -> filter market data
  useEffect(() => {
    const newData = filterMarkets(
      marketsData,
      marketFilterDate || new Date(),
      marketFilterInternational,
      marketFilterAccessible,
      marketFilterCosts,
      marketFilterDate,
      marketFilterAction,
      marketFilterTrain,
      marketFilterTime,
      marketFilterFulltext,
    );
    // const newData 0
    setMarketsData(JSON.parse(JSON.stringify(newData)));
  }, [
    marketFilterInternational,
    marketFilterAccessible,
    marketFilterCosts,
    marketFilterDate,
    marketFilterAction,
    marketFilterTrain,
    marketFilterTime,
    marketFilterFulltext,
  ]);

  // when the sidebar is closed -> set markerId to null
  // (only on a real close open->closed, not on the initial mount where a
  // deep-linked ?id= may be setting marketId in the same batch)
  const prevSidebarInfoOpen = useRef(sidebarInfoOpen);
  useEffect(() => {
    if (prevSidebarInfoOpen.current && !sidebarInfoOpen) {
      setMarketId(null);
    }
    prevSidebarInfoOpen.current = sidebarInfoOpen;
  }, [sidebarInfoOpen]);

  // when the nav view changes
  // -> set the mobile height (it differs for some views)
  // and close the info sidebar
  useEffect(() => {
    const navViewFiltered = navViews.filter((d) => d.value === navView);
    // @ts-ignore
    setMobileHeight(navViewFiltered[0].mobileHeight);
    setSidebarInfoOpen(false);
  }, [navView]);

  const firstRender = useRef(true);

  const [initial, setInitial] = useState(false);

  // if the intro modal should show a under construction text
  const [underConstruction, setUnderConstruction] = useState<boolean>(false);

  useEffect(() => {
    if (firstRender.current) {
      setInitial(true);
    }
    firstRender.current = false;
    return () => {
      firstRender.current = true;
    };
  }, []);

  return (
    <>
      <Head />
      <div
        id="snowId"
        className="w-full h-full absolute z-50 pointer-events-none overflow-hidden"
      >
      </div>
      <IntroModal
        modalOpen={modalOpen}
        setModalOpen={setModalOpen}
        setNavView={setNavView}
        setSidebarMenuOpen={setSidebarMenuOpen}
        underConstruction={underConstruction}
      />
      <SidebarWrapper
        classes="z-20"
        position="left"
        isOpen={sidebarMenuOpen}
        setOpen={setSidebarMenuOpen}
        closeSymbol="cross"
        mobileHeight={mobileHeight}
      >
        {navView === "filter" && (
          <SidebarContentFilter
            marketsData={marketsData}
            setMarketId={setMarketId}
            setMarketData={setMarketData}
            setZoomToCenter={setZoomToCenter}
            setMapZoom={setMapZoom}
            marketFilterInternational={marketFilterInternational}
            setMarketFilterInternational={setMarketFilterInternational}
            marketFilterAccessible={marketFilterAccessible}
            setMarketFilterAccessible={setMarketFilterAccessible}
            marketFilterCosts={marketFilterCosts}
            setMarketFilterCosts={setMarketFilterCosts}
            marketFilterDate={marketFilterDate}
            setMarketFilterDate={setMarketFilterDate}
            marketFilterTime={marketFilterTime}
            setMarketFilterTime={setMarketFilterTime}
            marketFilterAction={marketFilterAction}
            setMarketFilterAction={setMarketFilterAction}
            marketFilterTrain={marketFilterTrain}
            setMarketFilterTrain={setMarketFilterTrain}
            marketFilterFulltext={marketFilterFulltext}
            setMarketFilterFulltext={setMarketFilterFulltext}
          />
        )}
        {navView === "info" && <SidebarContentInfo />}
      </SidebarWrapper>
      {/* market data information */}
      <SidebarWrapper
        classes="z-30"
        position="left"
        isOpen={sidebarInfoOpen}
        setOpen={setSidebarInfoOpen}
        closeSymbol="cross"
        mobileHeight="full"
      >
        {marketData && marketId && <SidebarMarket marketData={marketData} />}
      </SidebarWrapper>
      <SidebarNav
        navViews={navViews}
        setNavView={setNavView}
        navView={navView}
        sidebarMenuOpen={sidebarMenuOpen}
        setSidebarMenuOpen={setSidebarMenuOpen}
        setModalOpen={setModalOpen}
        marketId={marketId}
        setMarketId={setMarketId}
      />
      <SnowNav></SnowNav>
      <SidebarContext.Provider value={{ setSidebarMenuOpen, rightSidebarOpen, setRightSidebarOpen }}>
        <WeatherOverlay marketFilterDate={marketFilterDate} />
        <InitialAudioContext.Provider value={{ initial, setInitial }}>
          <MusicPlayerOverlay tracks={tracks} />
        </InitialAudioContext.Provider>
      </SidebarContext.Provider>

      <MapComponent
        mapData={mapData}
        marketsData={marketsData}
        zoomToCenter={zoomToCenter}
        mapZoom={mapZoom}
        setMarketId={setMarketId}
        setMarketData={setMarketData}
        marketId={marketId}
      />
      <MapNav mapZoom={mapZoom} setMapZoom={setMapZoom} />
    </>
  );
};

export default MapSite;
